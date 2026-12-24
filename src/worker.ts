import { AccountAI, AiPaused } from "./byok.js";
import { createHmac, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { captureResult, type Capture } from "./capture.js";
import { guard } from "./input.js";
import { scanHealth } from "./health-scan.js";

type Job = {
  ai_generation: string | null; id: string; owner_id: string; kind: "embedding" | "extract" | "digest" | "hygiene" | "webhook";
  payload: Record<string, string>; attempts: number; lease_id: string;
};
export type Embedding = (input: string) => Promise<number[]>;

export class Worker {
  constructor(private pool: Pool, private options: {
    ai?: AccountAI; embed?: Embedding; capture?: Capture; webhookDestinations: ReadonlySet<string>; sendWebhook?: typeof fetch;
  }) {}

  async schedule() {
    await this.pool.query(`INSERT INTO osmiumvault.jobs(owner_id,kind,job_key)
      SELECT DISTINCT owner_id,'hygiene',to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD') FROM osmiumvault.memories
      ON CONFLICT DO NOTHING`);
    await this.pool.query(`INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload)
      SELECT DISTINCT owner_id,'digest',to_char(date_trunc('week',now() AT TIME ZONE 'UTC'),'YYYY-MM-DD'),
        jsonb_build_object('end',date_trunc('week',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')
      FROM osmiumvault.memories ON CONFLICT DO NOTHING`);
  }

  async step() {
    const { rows: [job] } = await this.pool.query<Job>(`WITH candidate AS (
      SELECT id FROM osmiumvault.jobs WHERE status='queued' AND available_at<=now()
        AND (leased_until IS NULL OR leased_until<now()) AND attempts<5
        AND (kind<>'extract' OR $2::boolean)
      ORDER BY available_at,id LIMIT 1 FOR UPDATE SKIP LOCKED
    ) UPDATE osmiumvault.jobs j SET lease_id=$1,leased_until=now()+interval '90 seconds',attempts=j.attempts+1
      FROM candidate WHERE j.id=candidate.id RETURNING j.*`, [randomUUID(),!!(this.options.ai || this.options.capture)]);
    if (!job) return false;
    try {
      const apply = await this.prepare(job);
      const db = await this.pool.connect();
      try {
        await db.query("BEGIN");
        const lease = await db.query("SELECT 1 FROM osmiumvault.jobs WHERE id=$1 AND lease_id=$2 AND status='queued' FOR UPDATE",
          [job.id,job.lease_id]);
        if (lease.rowCount) {
          await apply(db);
          await db.query("UPDATE osmiumvault.jobs SET status='done',payload='{}',lease_id=NULL,leased_until=NULL WHERE id=$1", [job.id]);
        }
        await db.query("COMMIT");
      } catch (error) {
        await db.query("ROLLBACK");
        throw error;
      } finally {
        db.release();
      }
     } catch (error) {
      if (error instanceof AiPaused) {
        await this.pool.query("UPDATE osmiumvault.jobs SET status='failed',payload='{}',lease_id=NULL,leased_until=NULL WHERE id=$1 AND lease_id=$2",
          [job.id,job.lease_id]);
        return true;
      }
      await this.pool.query(`UPDATE osmiumvault.jobs SET status=CASE WHEN attempts>=5 THEN 'failed' ELSE 'queued' END,
        payload=CASE WHEN attempts>=5 THEN '{}'::jsonb ELSE payload END,
        available_at=now()+make_interval(secs => LEAST(600,power(2,attempts)::int*5)),
        lease_id=NULL,leased_until=NULL WHERE id=$1 AND lease_id=$2`, [job.id,job.lease_id]);
      console.error(JSON.stringify({ level: "error", event: "job_failed", kind: job.kind, attempts: job.attempts, jobId: job.id }));
    }
    return true;
  }

  async reap() {
    await this.pool.query(`UPDATE osmiumvault.jobs SET status='failed',payload='{}',lease_id=NULL,leased_until=NULL
      WHERE status='queued' AND attempts>=5 AND leased_until<now()`);
  }

  private async prepare(job: Job): Promise<(db: PoolClient) => Promise<void>> {
    switch (job.kind) {
      case "embedding": return this.enrich(job);
      case "extract": return this.extract(job);
      case "webhook": return this.deliver(job);
      case "digest":
      case "hygiene": return async db => { await this.report(db,job); };
    }
  }

  private async enrich(job: Job): Promise<(db: PoolClient) => Promise<void>> {
    const { rows: [memory] } = await this.pool.query<{ title: string; content: string; tags: string[] }>(
      "SELECT title,content,tags FROM osmiumvault.memories WHERE owner_id=$1 AND id=$2", [job.owner_id,job.payload.memoryId]);
    if (!memory) return async () => {};
    guard([memory.title,memory.content,...memory.tags]);
    const text = memory.title + "\n" + memory.tags.join(", ") + "\n" + memory.content;
    const provider = await this.options.ai?.resolve(job.owner_id, job.ai_generation);
    const embed = provider?.embed ?? this.options.embed;
    let vector: number[] | null = null;
    try {
      if (embed) vector = await embed(text);
    } catch (error) {
      if (!(error instanceof AiPaused)) throw error;
      // Graph enrichment is local and remains useful when the provider pauses.
    }
    if (vector && (vector.length !== 1536 || !vector.every(Number.isFinite))) throw new Error("Invalid embedding");
    const identifiers = text.match(/\b(?:[A-Z][a-z]+(?: [A-Z][a-z]+){1,2}|[A-Z]{2,8}|[A-Za-z]+[A-Z][A-Za-z]+)\b/g) ?? [];
    const entities = [...new Set(identifiers.map(item => item.toLowerCase()))].slice(0,30);
    return async db => {
      const args = [job.owner_id,job.payload.memoryId,memory.title,memory.content,memory.tags];
      const match = "owner_id=$1 AND id=$2 AND title=$3 AND content=$4 AND tags=$5";
      const current = await db.query("SELECT 1 FROM osmiumvault.memories WHERE " + match + " FOR UPDATE", args);
      if (!current.rowCount) return;
      const activeProvider = !provider || (await db.query(
        "SELECT 1 FROM osmiumvault.openai_keys WHERE owner_id=$1 AND generation=$2 AND status='enabled' FOR SHARE",
        [job.owner_id,provider.generation]
      )).rowCount;
      if (vector && activeProvider) {
        await db.query("UPDATE osmiumvault.memories SET embedding=$6 WHERE " + match, [...args,JSON.stringify(vector)]);
      }
      await db.query("DELETE FROM osmiumvault.memory_entities WHERE memory_id=$1", [job.payload.memoryId]);
      await db.query("INSERT INTO osmiumvault.memory_entities(memory_id,entity) SELECT $1,unnest($2::text[])",
        [job.payload.memoryId,entities]);
      await db.query("INSERT INTO osmiumvault.audit_log(owner_id,action,memory_ids) VALUES ($1,'enrich_memory',ARRAY[$2::uuid])",
        [job.owner_id,job.payload.memoryId]);
    };
  }

  private async extract(job: Job): Promise<(db: PoolClient) => Promise<void>> {
    const provider = await this.options.ai?.resolve(job.owner_id, job.ai_generation);
    const capture = provider?.capture ?? this.options.capture;
    if (!capture) throw new AiPaused();
    guard([job.payload.chat]);
    const { suggestions } = captureResult.parse(await capture(job.payload.chat));
    const drafts = suggestions.flatMap(draft => {
      try {
        guard([draft.title,draft.content,...draft.tags]);
        return [{ ...draft, type: /\b(?:prefer|preference)\b/i.test(draft.content) ? "preference" :
          /\b(?:decided|decision|chose)\b/i.test(draft.content) ? "decision" : "fact" }];
      } catch { return []; }
    });
    return async db => {
      for (const [position,draft] of drafts.entries()) {
        await db.query(`INSERT INTO osmiumvault.capture_inbox(owner_id,collection_id,job_id,position,draft)
          SELECT $1,id,$2,$3,$4 FROM osmiumvault.collections WHERE owner_id=$1 AND id=$5
          ON CONFLICT DO NOTHING`, [job.owner_id,job.id,position,draft,job.payload.collectionId]);
      }
      await db.query("INSERT INTO osmiumvault.audit_log(owner_id,action) VALUES ($1,'extract_capture')",[job.owner_id]);
    };
  }

  private async deliver(job: Job): Promise<(db: PoolClient) => Promise<void>> {
    const { rows: [hook] } = await this.pool.query<{ destination: string; secret: string }>(
      "SELECT destination,secret FROM osmiumvault.webhooks WHERE owner_id=$1 AND id=$2", [job.owner_id,job.payload.webhookId]);
    if (!hook || !this.options.webhookDestinations.has(hook.destination)) return async () => {};
    const body = JSON.stringify(job.payload);
    const timestamp = Math.floor(Date.now()/1000).toString();
    const signature = createHmac("sha256",hook.secret).update(timestamp + "." + body).digest("hex");
    const response = await (this.options.sendWebhook ?? fetch)(hook.destination,{ method: "POST", redirect: "error", body,
      signal: AbortSignal.timeout(8000), headers: { "Content-Type": "application/json",
        "Osmium-Event-Id": job.payload.eventId,"Osmium-Timestamp": timestamp,"Osmium-Signature": "sha256=" + signature } });
    await response.body?.cancel();
    if (!response.ok) throw new Error("Webhook delivery failed");
    return async () => {};
  }

  private async report(db: PoolClient,job: Job) {
    const period = job.kind === "digest" ? job.payload.end.slice(0,10) : new Date().toISOString().slice(0,10);
    let report: object;
    if (job.kind === "hygiene") {
      const expired = await db.query<{ id: string }>(`UPDATE osmiumvault.memories SET archived_at=now()
        WHERE owner_id=$1 AND archived_at IS NULL AND expires_at<=now() RETURNING id`, [job.owner_id]);
      if (expired.rowCount) await db.query("INSERT INTO osmiumvault.audit_log(owner_id,action,memory_ids) VALUES ($1,'expire_memory',$2)",
        [job.owner_id,expired.rows.map(row => row.id)]);
      report = await scanHealth(db,job.owner_id,null,90,200);
    } else {
      const { rows } = await db.query(`WITH changed AS (
          SELECT event.memory_id,max(created_at) AS occurred_at
          FROM osmiumvault.audit_log CROSS JOIN LATERAL unnest(memory_ids) AS event(memory_id)
          WHERE owner_id=$1 AND created_at >= $2::timestamptz-interval '7 days'
            AND created_at < $2::timestamptz AND action IN ('save_memory','edit_memory','import_memories',
              'undo_memory','merge_memory','restore_memory','accept_capture')
          GROUP BY memory_id
        ) SELECT m.id,m.title,CASE WHEN m.created_at >= $2::timestamptz-interval '7 days' THEN 'new' ELSE 'changed' END AS kind
          FROM changed c JOIN osmiumvault.memories m ON m.id=c.memory_id AND m.owner_id=$1
          ORDER BY c.occurred_at DESC,m.id DESC LIMIT 101`, [job.owner_id,job.payload.end]);
      report = { entries: rows.slice(0,100), truncated: rows.length>100 };
    }
    await db.query("INSERT INTO osmiumvault.audit_log(owner_id,action) VALUES ($1,$2)",[job.owner_id,"generate_" + job.kind]);
    await db.query("INSERT INTO osmiumvault.reports(owner_id,kind,period,report) VALUES ($1,$2,$3,$4) ON CONFLICT DO NOTHING",
      [job.owner_id,job.kind,period,report]);
  }
}
