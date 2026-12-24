import type { AccountAI } from "./byok.js";
import { createHash, randomBytes } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import type { z } from "zod";
import { Problem, guard, memory, changes, collection, search, grants, context } from "./input.js";

import { scanHealth } from "./health-scan.js";
import type { OverviewQuery, Summary, Transfer } from "./review.js";

export type Actor = { ownerId: string; keyId?: string; keyDigest?: string };
type Memory = z.infer<typeof memory>;
type Changes = z.infer<typeof changes>;
type Collection = z.infer<typeof collection>;
type Search = z.infer<typeof search>;
type Grants = z.infer<typeof grants>;
type StoredMemory = Omit<Memory, "title" | "expiresAt"> & {
  id: string; title: string; createdAt: Date; updatedAt: Date; archivedAt: Date | null;
  expiresAt: Date | string | null; capturedBy: string | null; revision: number;
};
const memoryColumns = `m.id,m.title,m.content,m.tags,m.collection_id AS "collectionId",
  m.created_at AS "createdAt",m.updated_at AS "updatedAt",m.project_id AS "projectId",
  m.memory_type AS type,m.summary,m.pinned,m.importance,m.expires_at AS "expiresAt",
  m.archived_at AS "archivedAt",m.captured_by AS "capturedBy",m.revision`;
function excerpt(content: string, limit: number) {
  const clean = content.trim().replace(/\s+/g, " ");
  return clean.length <= limit ? clean : clean.slice(0, limit - 1).trimEnd() + "�";
}
const keyHash = (key: string) => createHash("sha256").update(key).digest("hex");

export class Vault {
  private readonly queryVectors = new Map<string, { value: string; expires: number }>();
  private readonly hotSearches = new Map<string, { expires: number; rows: StoredMemory[] }>();
  constructor(private pool: Pool, private embed?: (text: string) => Promise<number[]>,
    private options: { ai?: AccountAI; asyncEmbedding?: boolean; requestsPerDay?: number } = {}) {}

  async toolActor(token: string): Promise<Actor> {
    if (!/^ovk_[A-Za-z0-9_-]{43}$/.test(token)) throw new Problem(401, "Invalid tool key");
    const { rows } = await this.pool.query<Actor>(
      'SELECT owner_id AS "ownerId", id AS "keyId" FROM osmiumvault.tool_keys WHERE key_hash=$1 AND revoked_at IS NULL',
      [keyHash(token)]
    );
    if (!rows[0]) throw new Problem(401, "Invalid tool key");
    return { ...rows[0], keyDigest: keyHash(token) };
  }

  async oauthActor(ownerId: string, clientId: string): Promise<Actor> {
    const { rows } = await this.pool.query<Actor>(
      'SELECT owner_id AS "ownerId", id AS "keyId" FROM osmiumvault.tool_keys WHERE owner_id=$1 AND oauth_client_id=$2 AND revoked_at IS NULL',
      [ownerId, clientId]
    );
    if (!rows[0]) throw new Problem(403, "This OAuth connector has no active vault grant");
    return rows[0];
  }

  async connectOAuth(actor: Actor, clientId: string, name: string, grants: Grants) {
    guard([name]);
    return this.transaction(actor, async db => {
      const { rows: [connection] } = await db.query(
        `INSERT INTO osmiumvault.tool_keys(owner_id,name,oauth_client_id) VALUES ($1,$2,$3)
         ON CONFLICT (owner_id,oauth_client_id) WHERE oauth_client_id IS NOT NULL AND revoked_at IS NULL
         DO UPDATE SET name=excluded.name RETURNING id,name,oauth_client_id AS "oauthClientId"`,
        [actor.ownerId, name, clientId]
      );
      await this.replaceGrants(db, actor, connection.id, grants);
      await this.audit(db, actor, "authorize_oauth_connector");
      return { ...connection, grants };
    });
  }

  private async transaction<T>(actor: Actor, run: (db: PoolClient) => Promise<T>): Promise<T> {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN ISOLATION LEVEL REPEATABLE READ");
      if (actor.keyId) {
        const key = await db.query(
          "SELECT 1 FROM osmiumvault.tool_keys WHERE owner_id=$1 AND id=$2 AND revoked_at IS NULL AND ($3::text IS NULL OR key_hash=$3) FOR SHARE",
          [actor.ownerId, actor.keyId, actor.keyDigest ?? null]
        );
        if (!key.rowCount) throw new Problem(401, "Invalid tool key");
      }
      const result = await run(db);
      await db.query("COMMIT");
      return result;
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }

  private async audit(db: PoolClient, actor: Actor, action: string, ids: string[] = []) {
    await db.query("INSERT INTO osmiumvault.audit_log(owner_id,key_id,action,memory_ids) VALUES ($1,$2,$3,$4)",
      [actor.ownerId, actor.keyId ?? null, action, ids]);
  }

  async auditRejectedToolCall(actor: Actor, action: string) {
    await this.pool.query("INSERT INTO osmiumvault.audit_log(owner_id,key_id,action) VALUES ($1,$2,$3)",
      [actor.ownerId, actor.keyId, action + "_failed"]);
  }

  private access(alias: string, write = false) {
    return `($2::uuid IS NULL OR EXISTS (SELECT 1 FROM osmiumvault.grants g
      WHERE g.owner_id=$1 AND g.key_id=$2 AND g.collection_id=${alias}${write ? " AND g.can_write" : ""}))`;
  }

  private async checkCollection(db: PoolClient, actor: Actor, collectionId: string, write = false) {
    const { rowCount } = await db.query(
      `SELECT 1 FROM osmiumvault.collections c WHERE c.owner_id=$1 AND c.id=$3 AND ${this.access("c.id", write)}`,
      [actor.ownerId, actor.keyId ?? null, collectionId]
    );
    if (!rowCount) throw new Problem(404, "Collection not found");
  }

  private async find(db: PoolClient, actor: Actor, id: string, write = false) {
    const { rows } = await db.query<StoredMemory>(
      `SELECT ${memoryColumns} FROM osmiumvault.memories m WHERE m.owner_id=$1 AND m.id=$3
       AND ${this.access("m.collection_id", write)}
       ${actor.keyId && !write ? "AND m.archived_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>now())" : ""}
       ${write ? "FOR UPDATE OF m" : ""}`,
      [actor.ownerId, actor.keyId ?? null, id]
    );
    if (!rows[0]) throw new Problem(404, "Memory not found");
    return rows[0];
  }

  private async vector(data: string, embed = this.embed) {
    if (!embed) return null;
    try {
      const values = await embed(data);
      if (values.length !== 1536 || !values.every(Number.isFinite)) return null;
      return JSON.stringify(values);
    } catch {
      return null;
    }
  }

  private async vectorNamespace(db: PoolClient) {
    const { rows } = await db.query<{ name: string }>(`SELECT quote_ident(n.nspname) AS name
      FROM pg_extension e JOIN pg_namespace n ON n.oid=e.extnamespace WHERE e.extname='vector'`);
    return rows[0]?.name;
  }

  private async setVector(db: PoolClient, id: string, data: StoredMemory) {
    if (!this.embed || this.options.asyncEmbedding) return;
    const value = await this.vector(`${data.title}\n${data.tags.join(", ")}\n${data.content}`);
    const schema = await this.vectorNamespace(db);
    if (schema) await db.query(`UPDATE osmiumvault.memories SET embedding=$2::${schema}.vector WHERE id=$1`, [id, value]);
  }

  async save(actor: Actor, data: Memory) {
    return this.saveInCollection(actor, data, data.collectionId, false);
  }

  async saveInCollection(actor: Actor, data: Omit<Memory, "collectionId">, collection: string, allowName = true) {
    const title = data.title ?? excerpt(data.content.trim().split("\n", 1)[0], 100);
    const summary = data.summary ?? excerpt(data.content, 400);
    guard([title, summary, data.content, ...data.tags]);
    return this.transaction(actor, async db => {
      const { rows: [target] } = await db.query<{ id: string }>(
        `SELECT c.id FROM osmiumvault.collections c WHERE c.owner_id=$1 AND ${this.access("c.id", true)}
         AND (c.id::text=$3 OR ($4::boolean AND lower(c.name)=lower($3))) ORDER BY (c.id::text=$3) DESC LIMIT 1`,
        [actor.ownerId, actor.keyId ?? null, collection.toLowerCase(), allowName]
      );
      if (!target) throw new Problem(404, "Collection not found");
      return this.insertMemory(db, actor, { ...data, collectionId: target.id }, title, summary);
    });
  }

  private async insertMemory(db: PoolClient, actor: Actor, data: Memory, title: string, summary: string,
    action = "save_memory") {
    if (data.projectId) await this.checkProject(db, actor, data.projectId);
    const { rows: [saved] } = await db.query<StoredMemory>(
      `INSERT INTO osmiumvault.memories AS m(owner_id,collection_id,title,content,tags,project_id,memory_type,
        summary,pinned,importance,expires_at,captured_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING ${memoryColumns}`,
      [actor.ownerId, data.collectionId, title, data.content, data.tags, data.projectId ?? null,
        data.type ?? "fact", summary, data.pinned ?? false, data.importance ?? 0, data.expiresAt ?? null, actor.keyId ?? null]
    );
    await this.setVector(db, saved.id, saved);
    await this.flagConflicts(db, actor, saved.id);
    await this.audit(db, actor, action, [saved.id]);
    return saved;
  }

  async get(actor: Actor, id: string) {
    return this.transaction(actor, async db => {
      const found = await this.find(db, actor, id);
      await this.audit(db, actor, "get_memory", [id]);
      return found;
    });
  }

  private async writeMemory(db: PoolClient, actor: Actor, current: StoredMemory, data: StoredMemory, action: string) {
    guard([data.title, data.summary ?? "", data.content, ...data.tags]);
    if (data.collectionId !== current.collectionId) await this.checkCollection(db, actor, data.collectionId, true);
    if (data.projectId) await this.checkProject(db, actor, data.projectId);
    const { rows: [saved] } = await db.query<StoredMemory>(
      `UPDATE osmiumvault.memories AS m SET collection_id=$2,project_id=$3,title=$4,content=$5,tags=$6,summary=$7,
        memory_type=$8,pinned=$9,importance=$10,expires_at=$11,archived_at=$12
        WHERE m.id=$1 RETURNING ${memoryColumns}`,
      [current.id, data.collectionId, data.projectId, data.title, data.content, data.tags, data.summary,
        data.type, data.pinned, data.importance, data.expiresAt, data.archivedAt]
    );
    if (data.title !== current.title || data.content !== current.content || data.tags !== current.tags) {
      await db.query("UPDATE osmiumvault.memories SET embedding=NULL WHERE id=$1", [current.id]);
      await this.setVector(db, current.id, saved);
    }
    if (action === "edit_memory" || action === "undo_memory" || action === "merge_memory" || action === "restore_memory") {
      await this.flagConflicts(db, actor, current.id);
    }
    await this.audit(db, actor, action, [current.id]);
    return saved;
  }

  async edit(actor: Actor, id: string, patch: Changes) {
    return this.transaction(actor, async db => {
      const current = await this.find(db, actor, id, true);
      const data = { ...current, ...patch, title: patch.title ?? current.title };
      if (patch.content !== undefined && patch.summary === undefined) data.summary = excerpt(patch.content, 400);
      return this.writeMemory(db, actor, current, data, "edit_memory");
    });
  }

  async archive(actor: Actor, id: string, archived: boolean) {
    return this.transaction(actor, async db => {
      const current = await this.find(db, actor, id, true);
      const data = { ...current, archivedAt: archived ? current.archivedAt ?? new Date() : null };
      if (!archived && current.expiresAt && new Date(current.expiresAt).getTime() <= Date.now()) data.expiresAt = null;
      return this.writeMemory(db, actor, current, data, archived ? "archive_memory" : "restore_memory");
    });
  }

  async versions(actor: Actor, id: string) {
    return this.transaction(actor, async db => {
      const current = await this.find(db, actor, id);
      const { rows } = await db.query(
        'SELECT revision,created_at AS "createdAt",snapshot FROM osmiumvault.memory_versions WHERE memory_id=$1 ORDER BY revision DESC LIMIT 100',
        [id]
      );
      await this.audit(db, actor, "read_memory_versions", [id]);
      return { revision: current.revision, versions: rows };
    });
  }

  async undo(actor: Actor, id: string, revision: number) {
    return this.transaction(actor, async db => {
      const current = await this.find(db, actor, id, true);
      const { rows: [version] } = await db.query<{ snapshot: StoredMemory }>(
        "SELECT snapshot FROM osmiumvault.memory_versions WHERE memory_id=$1 AND revision=$2", [id, revision]
      );
      if (!version) throw new Problem(404, "Memory version not found");
      return this.writeMemory(db, actor, current, { ...current, ...version.snapshot }, "undo_memory");
    });
  }

  async merge(actor: Actor, targetId: string, sourceId: string) {
    if (targetId === sourceId) throw new Problem(400, "Choose two different memories");
    return this.transaction(actor, async db => {
      const [first, second] = [targetId, sourceId].sort();
      const locked = [await this.find(db, actor, first, true), await this.find(db, actor, second, true)];
      const target = locked.find(item => item.id === targetId)!;
      const source = locked.find(item => item.id === sourceId)!;
      if (target.collectionId !== source.collectionId || target.projectId !== source.projectId ||
          target.archivedAt || source.archivedAt) throw new Problem(409, "Merge active memories in the same collection and project");
      const content = target.content.trim() === source.content.trim() ? target.content : target.content + "\n\n" + source.content;
      const tags = [...new Set([...target.tags, ...source.tags])];
      if (content.length > 24000 || tags.length > 20) throw new Problem(409, "Merged memory exceeds content or tag limits");
      await this.writeMemory(db, actor, source, { ...source, archivedAt: new Date() }, "archive_merged_memory");
      await db.query("UPDATE osmiumvault.memory_conflicts SET status='resolved' WHERE owner_id=$1 AND status='open' AND (first_id=$2 OR second_id=$2)",
        [actor.ownerId, sourceId]);
      return this.writeMemory(db, actor, target, { ...target, content, tags,
        summary: excerpt(content, 400), pinned: target.pinned || source.pinned,
        importance: Math.max(target.importance ?? 0, source.importance ?? 0) }, "merge_memory");
    });
  }

  private async flagConflicts(db: PoolClient, actor: Actor, id: string | string[]) {
    await db.query(`INSERT INTO osmiumvault.memory_conflicts(owner_id,first_id,second_id,first_revision,second_revision)
      SELECT a.owner_id,least(a.id,b.id),greatest(a.id,b.id),
        CASE WHEN a.id<b.id THEN a.revision ELSE b.revision END,
        CASE WHEN a.id<b.id THEN b.revision ELSE a.revision END
      FROM osmiumvault.memories a JOIN osmiumvault.memories b ON a.owner_id=b.owner_id AND a.collection_id=b.collection_id
        AND a.project_id IS NOT DISTINCT FROM b.project_id AND a.id<>b.id
      WHERE a.owner_id=$1 AND a.id=ANY($2::uuid[]) AND a.archived_at IS NULL AND b.archived_at IS NULL
        AND (a.expires_at IS NULL OR a.expires_at>now()) AND (b.expires_at IS NULL OR b.expires_at>now())
        AND (lower(regexp_replace(a.title,'\\s+',' ','g'))=lower(regexp_replace(b.title,'\\s+',' ','g'))
          OR (osmiumvault.claim_topic(a.content) IS NOT NULL AND osmiumvault.claim_topic(a.content)=osmiumvault.claim_topic(b.content)))
        AND lower(regexp_replace(a.content,'\\s+',' ','g'))<>lower(regexp_replace(b.content,'\\s+',' ','g'))
      ON CONFLICT DO NOTHING`, [actor.ownerId,Array.isArray(id) ? id : [id]]);
  }

  async conflicts(actor: Actor) {
    return this.transaction(actor, async db => {
      const { rows } = await db.query(
        `SELECT c.id,c.first_id AS "firstId",c.second_id AS "secondId",a.title AS "firstTitle",c.status,c.created_at AS "createdAt"
         FROM osmiumvault.memory_conflicts c JOIN osmiumvault.memories a ON a.id=c.first_id AND a.revision=c.first_revision
         JOIN osmiumvault.memories b ON b.id=c.second_id AND b.revision=c.second_revision
         WHERE c.owner_id=$1 AND a.archived_at IS NULL AND b.archived_at IS NULL
           AND (a.expires_at IS NULL OR a.expires_at>now()) AND (b.expires_at IS NULL OR b.expires_at>now())
         ORDER BY (c.status='open') DESC,c.created_at DESC LIMIT 100`, [actor.ownerId]);
      await this.audit(db, actor, "read_conflicts", [...new Set<string>(rows.flatMap(row => [row.firstId, row.secondId]))]);
      return rows;
    });
  }

  async resolveConflict(actor: Actor, id: string, status: "dismissed" | "resolved") {
    return this.transaction(actor, async db => {
      const result = await db.query(
        "UPDATE osmiumvault.memory_conflicts SET status=$3 WHERE owner_id=$1 AND id=$2 AND status='open' RETURNING first_id,second_id",
        [actor.ownerId,id,status]);
      if (!result.rowCount) throw new Problem(404, "Open conflict not found");
      await this.audit(db, actor, "review_conflict", [result.rows[0].first_id,result.rows[0].second_id]);
    });
  }

  async remove(actor: Actor, id: string) {
    return this.transaction(actor, async db => {
      await this.find(db, actor, id, true);
      await db.query("DELETE FROM osmiumvault.memories WHERE id=$1", [id]);
      await this.audit(db, actor, "delete_memory", [id]);
      return { id, deleted: true };
    });
  }

  async list(actor: Actor, input: Search, project?: string) {
    // Skip provider calls for queries that look like credentials.
    let vector: string | null = null;
    if (input.query) {
      let safe = true;
      try { guard([input.query]); } catch { safe = false; }
      const provider = safe ? await this.options.ai?.resolve(actor.ownerId) : undefined;
      const embed = provider?.embed ?? this.embed;
      if (safe && embed) {
        const key = createHash("sha256").update(JSON.stringify([actor.ownerId,actor.keyId,provider?.generation,input.query])).digest("hex");
        const hit = this.queryVectors.get(key);
        vector = hit && hit.expires>Date.now() ? hit.value : await this.vector(input.query, embed);
        if (vector) {
          if (this.queryVectors.size>=100) this.queryVectors.delete(this.queryVectors.keys().next().value!);
          this.queryVectors.set(key,{ value: vector,expires: Date.now()+5000 });
        }
      }
    }
    return this.transaction(actor, async db => {
      const cachedQuery = input.query && (input.state === undefined || input.state === "active");
      const epoch = cachedQuery ? (await db.query("SELECT version FROM osmiumvault.search_epochs WHERE owner_id=$1", [actor.ownerId])).rows[0]?.version : null;
      const cacheKey = epoch == null ? null : JSON.stringify([actor.ownerId,actor.keyId,epoch,input,project,!!vector]);
      const hit = cacheKey ? this.hotSearches.get(cacheKey) : undefined;
      if (hit && hit.expires>Date.now()) {
        await this.audit(db, actor, project ? "get_project_context" : "search_memories", hit.rows.map(row => row.id));
        return hit.rows;
      }
      const schema = vector ? await this.vectorNamespace(db) : null;
      const distance = schema ? `m.embedding OPERATOR(${schema}.<=>) $15::${schema}.vector` : "NULL::float8";
      const lexical = "m.search_document @@ websearch_to_tsquery('english', $4)";
      const values: unknown[] = [actor.ownerId, actor.keyId ?? null, input.collectionId ?? null,
        input.query, project ?? null, input.limit, input.offset, input.projectId ?? null,
        input.toolId ?? null, input.tag ?? null, input.type ?? null, input.from ?? null,
        input.to ?? null, actor.keyId ? "active" : input.state ?? "active"];
      if (schema) values.push(vector);
      const { rows } = await db.query<StoredMemory>(
        `SELECT ${memoryColumns}
         FROM osmiumvault.memories m JOIN osmiumvault.collections c ON c.id=m.collection_id
         LEFT JOIN osmiumvault.projects p ON p.id=m.project_id
         WHERE m.owner_id=$1 AND ${this.access("m.collection_id")} AND ($3::uuid IS NULL OR m.collection_id=$3)
           AND ($5::text IS NULL OR lower(c.name)=lower($5) OR lower(p.name)=lower($5))
           AND ($8::uuid IS NULL OR m.project_id=$8)
           AND ($9::uuid IS NULL OR m.captured_by=$9)
           AND ($10::text IS NULL OR EXISTS(SELECT 1 FROM unnest(m.tags) tag WHERE lower(tag)=lower($10)))
           AND ($11::text IS NULL OR m.memory_type=$11)
           AND ($12::timestamptz IS NULL OR m.created_at >= $12)
           AND ($13::timestamptz IS NULL OR m.created_at <= $13)
           AND ($14='all' OR ($14='archived')=(m.archived_at IS NOT NULL OR COALESCE(m.expires_at<=now(),false)))
           AND ($4='' OR ${lexical} OR (${distance}) < 0.45)
         ORDER BY ${input.order === "updated" ? "m.updated_at DESC, m.id DESC," : ""} (CASE WHEN $4='' THEN m.pinned ELSE false END) DESC, (CASE WHEN $4='' THEN 0 ELSE
           ts_rank(m.search_document, websearch_to_tsquery('english', $4)) +
           GREATEST(0, 0.45 - (${distance})) END)
           + m.importance * 0.04 + CASE WHEN m.pinned THEN 0.12 ELSE 0 END
           + 0.08 / (1 + GREATEST(0,extract(epoch FROM now()-m.updated_at))/604800) DESC,
           m.updated_at DESC, m.id DESC
         LIMIT $6 OFFSET $7`, values
      );
      await this.audit(db, actor, project ? "get_project_context" : "search_memories", rows.map(row => row.id));
      if (cacheKey) {
        if (this.hotSearches.size>=100) this.hotSearches.delete(this.hotSearches.keys().next().value!);
        const expiry = Math.min(Date.now()+5000,...rows.map(row => row.expiresAt ? new Date(row.expiresAt).getTime() : Infinity));
        this.hotSearches.set(cacheKey,{ expires: expiry, rows });
      }
      return rows;
    });
  }

  private async checkProject(db: PoolClient, actor: Actor, id: string) {
    const result = await db.query("SELECT 1 FROM osmiumvault.projects WHERE owner_id=$1 AND id=$2", [actor.ownerId,id]);
    if (!result.rowCount) throw new Problem(404, "Project not found");
  }

  async projects(actor: Actor) {
    return this.transaction(actor, async db => {
      const { rows } = await db.query('SELECT id,name,description,created_at AS "createdAt" FROM osmiumvault.projects WHERE owner_id=$1 ORDER BY lower(name),id',
        [actor.ownerId]);
      await this.audit(db, actor, "list_projects");
      return rows;
    });
  }

  async saveProject(actor: Actor, data: Collection, id?: string) {
    guard([data.name,data.description]);
    return this.transaction(actor, async db => {
      const columns = 'id,name,description,created_at AS "createdAt"';
      const { rows: [saved] } = id
        ? await db.query(`UPDATE osmiumvault.projects SET name=$2,description=$3 WHERE owner_id=$1 AND id=$4 RETURNING ${columns}`,
          [actor.ownerId,data.name,data.description,id])
        : await db.query(`INSERT INTO osmiumvault.projects(owner_id,name,description) VALUES ($1,$2,$3) RETURNING ${columns}`,
          [actor.ownerId,data.name,data.description]);
      if (!saved) throw new Problem(404, "Project not found");
      await this.audit(db, actor, id ? "edit_project" : "create_project");
      return saved;
    });
  }

  async removeProject(actor: Actor, id: string) {
    return this.transaction(actor, async db => {
      const result = await db.query("DELETE FROM osmiumvault.projects WHERE owner_id=$1 AND id=$2", [actor.ownerId,id]);
      if (!result.rowCount) throw new Problem(404, "Project not found");
      await this.audit(db, actor, "delete_project");
    });
  }

  async collections(actor: Actor) {
    return this.transaction(actor, async db => {
      const { rows } = await db.query(
        `SELECT c.id,c.name,c.description,c.created_at AS "createdAt" FROM osmiumvault.collections c
         WHERE c.owner_id=$1 AND ${this.access("c.id")} ORDER BY lower(c.name),c.id`,
        [actor.ownerId,actor.keyId ?? null]
      );
      await this.audit(db, actor, "list_collections");
      return rows;
    });
  }

  async contextPack(actor: Actor, input: z.infer<typeof context>) {
    const { tokenBudget, ...filters } = input;
    const candidates = await this.list(actor, { ...filters, limit: 50, offset: 0 });
    const entries = [];
    let estimatedTokens = 2;
    for (const { id, title, content, summary, tags, type } of candidates) {
      let entry = { id, title, content, tags, type };
      const cost = () => Buffer.byteLength(JSON.stringify(entry), "utf8") + 1;
      if (estimatedTokens + cost() > tokenBudget) entry = { ...entry, content: summary ?? "" };
      if (estimatedTokens + cost() > tokenBudget) continue;
      estimatedTokens += cost();
      entries.push(entry);
    }
    return { entries, estimatedTokens, tokenBudget };
  }

  async related(actor: Actor, id: string) {
    return this.transaction(actor, async db => {
      const seed = await this.find(db, actor, id);
      const { rows } = await db.query<StoredMemory>(
        `SELECT ${memoryColumns} FROM osmiumvault.memories m
         WHERE m.owner_id=$1 AND ${this.access("m.collection_id")} AND m.id<>$3
         AND (m.tags && $4::text[] OR m.project_id=$5::uuid)
         AND m.archived_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>now())
         ORDER BY (SELECT count(*) FROM unnest(m.tags) tag WHERE tag=ANY($4::text[])) DESC,
           (m.project_id=$5::uuid) DESC NULLS LAST,m.importance DESC,m.updated_at DESC,m.id DESC LIMIT 20`,
        [actor.ownerId,actor.keyId ?? null,id,seed.tags,seed.projectId ?? null]);
      await this.audit(db, actor, "related_memories", [id,...rows.map(row => row.id)]);
      return rows;
    });
  }

  async saveCollection(actor: Actor, data: Collection, id?: string) {
    guard([data.name, data.description]);
    return this.transaction(actor, async db => {
      const columns = 'id,name,description,created_at AS "createdAt"';
      const { rows: [saved] } = id
        ? await db.query(`UPDATE osmiumvault.collections SET name=$2,description=$3 WHERE owner_id=$1 AND id=$4 RETURNING ${columns}`,
          [actor.ownerId, data.name, data.description, id])
        : await db.query(`INSERT INTO osmiumvault.collections(owner_id,name,description) VALUES ($1,$2,$3) RETURNING ${columns}`,
          [actor.ownerId, data.name, data.description]);
      if (!saved) throw new Problem(404, "Collection not found");
      await this.audit(db, actor, id ? "edit_collection" : "create_collection");
      return saved;
    });
  }

  async removeCollection(actor: Actor, id: string) {
    await this.transaction(actor, async db => {
      const removed = await db.query("DELETE FROM osmiumvault.collections WHERE owner_id=$1 AND id=$2", [actor.ownerId, id]);
      if (!removed.rowCount) throw new Problem(404, "Collection not found");
      await this.audit(db, actor, "delete_collection");
    });
  }

  private async replaceGrants(db: PoolClient, actor: Actor, keyId: string, grants: Grants) {
    await db.query("DELETE FROM osmiumvault.grants WHERE owner_id=$1 AND key_id=$2", [actor.ownerId, keyId]);
    for (const grant of grants) {
      await this.checkCollection(db, actor, grant.collectionId);
      await db.query("INSERT INTO osmiumvault.grants(owner_id,key_id,collection_id,can_write) VALUES ($1,$2,$3,$4)",
        [actor.ownerId, keyId, grant.collectionId, grant.access === "write"]);
    }
  }

  async createKey(actor: Actor, name: string, grants: Grants) {
    guard([name]);
    const token = "ovk_" + randomBytes(32).toString("base64url");
    return this.transaction(actor, async db => {
      const { rows: [key] } = await db.query(
        'INSERT INTO osmiumvault.tool_keys(owner_id,name,key_hash) VALUES ($1,$2,$3) RETURNING id,name,created_at AS "createdAt"',
        [actor.ownerId, name, keyHash(token)]
      );
      await this.replaceGrants(db, actor, key.id, grants);
      await this.audit(db, actor, "create_tool_key");
      return { ...key, grants, token };
    });
  }

  async keys(actor: Actor) {
    const { rows } = await this.pool.query(
      `SELECT k.id,k.name,k.oauth_client_id AS "oauthClientId",k.created_at AS "createdAt",k.revoked_at AS "revokedAt",
       COALESCE(jsonb_agg(jsonb_build_object('collectionId',g.collection_id,'access',
       CASE WHEN g.can_write THEN 'write' ELSE 'read' END) ORDER BY g.collection_id)
       FILTER(WHERE g.collection_id IS NOT NULL), '[]'::jsonb) AS grants
       FROM osmiumvault.tool_keys k LEFT JOIN osmiumvault.grants g ON k.id=g.key_id
       WHERE k.owner_id=$1 GROUP BY k.id ORDER BY k.created_at DESC`, [actor.ownerId]
    );
    await this.recordAccess(actor,"list_tool_keys");
    return rows;
  }

  async rotateKey(actor: Actor, id: string) {
    const token = "ovk_" + randomBytes(32).toString("base64url");
    return this.transaction(actor, async db => {
      const { rows: [key] } = await db.query(
        `UPDATE osmiumvault.tool_keys SET key_hash=$3
         WHERE owner_id=$1 AND id=$2 AND revoked_at IS NULL AND oauth_client_id IS NULL RETURNING id,name`,
        [actor.ownerId,id,keyHash(token)]);
      if (!key) throw new Problem(404, "Active API key not found");
      await this.audit(db, actor, "rotate_tool_key");
      return { ...key, token };
    });
  }

  async accountRequest(actor: Actor) {
    const limit = this.options.requestsPerDay ?? 2000;
    const updated = await this.pool.query(
      `INSERT INTO osmiumvault.usage_daily(owner_id,day,requests)
       VALUES ($1,(now() AT TIME ZONE 'UTC')::date,1)
       ON CONFLICT(owner_id,day) DO UPDATE SET requests=osmiumvault.usage_daily.requests+1
       WHERE osmiumvault.usage_daily.requests<$2`, [actor.ownerId,limit]);
    if (!updated.rowCount) throw new Problem(429, "Daily vault request limit reached");
  }

  async usage(actor: Actor) {
    const { rows } = await this.pool.query(
      `SELECT requests FROM osmiumvault.usage_daily WHERE owner_id=$1 AND day=(now() AT TIME ZONE 'UTC')::date`,
      [actor.ownerId]);
    await this.recordAccess(actor,"read_usage");
    return { plan: "free", dailyRequests: rows[0]?.requests ?? 0, dailyLimit: this.options.requestsPerDay ?? 2000, resets: "00:00 UTC" };
  }

  async recordAccess(actor: Actor, action: string) {
    await this.pool.query("INSERT INTO osmiumvault.audit_log(owner_id,key_id,action) VALUES ($1,$2,$3)",
      [actor.ownerId,actor.keyId ?? null,action]);
  }

  async deleteAll(actor: Actor) {
    return this.transaction(actor, async db => {
      await db.query("DELETE FROM osmiumvault.jobs WHERE owner_id=$1", [actor.ownerId]);
      await db.query("DELETE FROM osmiumvault.reports WHERE owner_id=$1",[actor.ownerId]);
      await db.query("DELETE FROM osmiumvault.imported_memories WHERE owner_id=$1",[actor.ownerId]);
      const result = await db.query("DELETE FROM osmiumvault.memories WHERE owner_id=$1 RETURNING id",[actor.ownerId]);
      await this.audit(db,actor,"delete_all_memories",result.rows.map(row => row.id));
      return { deleted: result.rowCount };
    });
  }

  async queueCapture(actor: Actor, collectionId: string, chat: string, requestId: string) {
    guard([chat]);
    return this.transaction(actor, async db => {
      await this.checkCollection(db,actor,collectionId,true);
      return this.insertCaptureJob(db, actor, collectionId, chat, requestId);
    });
  }

  async queueImport(actor: Actor,collectionId: string,transcripts: string[],requestId: string) {
    if (transcripts.length>500) throw new Problem(413,"Export contains too many transcript chunks");
    for (const chat of transcripts) guard([chat]);
    return this.transaction(actor,async db => {
      await this.checkCollection(db,actor,collectionId,true);
      const jobs = [];
      for (const [index,chat] of transcripts.entries()) {
        jobs.push(await this.insertCaptureJob(db,actor,collectionId,chat,requestId + ":" + index));
      }
      return { jobs };
    });
  }

  private async insertCaptureJob(db: PoolClient,actor: Actor,collectionId: string,chat: string,requestId: string) {
    const jobKey = createHash("sha256").update(JSON.stringify([collectionId,requestId,chat])).digest("hex");
    const { rows: [job] } = await db.query(
      `INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload) VALUES ($1,'extract',$2,$3)
       ON CONFLICT(owner_id,kind,job_key) DO UPDATE SET job_key=excluded.job_key RETURNING id,status`,
      [actor.ownerId,jobKey,{ collectionId,chat }]);
    await this.audit(db,actor,"queue_capture");
    return job;
  }

  async captureJobs(actor: Actor) {
    const { rows } = await this.pool.query(
      `SELECT j.id,j.status,j.attempts,
        (SELECT count(*)::int FROM osmiumvault.capture_inbox i
         WHERE i.job_id=j.id AND i.owner_id=j.owner_id) AS "draftCount"
       FROM osmiumvault.jobs j
       WHERE j.owner_id=$1 AND j.kind='extract'
       ORDER BY j.available_at DESC,j.id DESC LIMIT 10`, [actor.ownerId]
    );
    return rows;
  }

  async inbox(actor: Actor) {
    const { rows } = await this.pool.query(`SELECT id,collection_id AS "collectionId",draft,created_at AS "createdAt"
      FROM osmiumvault.capture_inbox WHERE owner_id=$1 AND status='pending' ORDER BY created_at DESC,id LIMIT 100`, [actor.ownerId]);
    await this.recordAccess(actor,"read_capture_inbox");
    return rows;
  }

  async reviewCapture(actor: Actor, id: string, accept: boolean) {
    return this.transaction(actor, async db => {
      const { rows: [draft] } = await db.query(
        `UPDATE osmiumvault.capture_inbox SET status=$3 WHERE owner_id=$1 AND id=$2 AND status='pending'
         RETURNING draft,collection_id`,
        [actor.ownerId,id,accept ? "accepted" : "dismissed"]);
      if (!draft) throw new Problem(404,"Pending capture not found");
      await this.audit(db,actor,accept ? "approve_capture" : "dismiss_capture");
      if (!accept) return { dismissed: true };
      const data = memory.parse({ ...draft.draft, collectionId: draft.collection_id });
      const title = data.title ?? excerpt(data.content,100);
      const summary = excerpt(data.content,400);
      guard([title,summary,data.content,...data.tags]);
      return this.insertMemory(db,actor,data,title,summary,"accept_capture");
    });
  }

  async backfill(actor: Actor) {
    return this.transaction(actor,async db => {
      const result = await db.query(`INSERT INTO osmiumvault.jobs(owner_id,kind,job_key,payload)
        SELECT owner_id,'embedding','backfill:' || id::text || ':' || revision,
          jsonb_build_object('memoryId',id) FROM osmiumvault.memories WHERE owner_id=$1 AND embedding IS NULL
        ON CONFLICT(owner_id,kind,job_key) DO UPDATE SET status='queued',attempts=0,available_at=now(),payload=excluded.payload
        WHERE osmiumvault.jobs.status IN ('failed','done')`, [actor.ownerId]);
      await this.audit(db,actor,"backfill_embeddings");
      return { queued: result.rowCount };
    });
  }

  async reports(actor: Actor) {
    const { rows } = await this.pool.query(
      'SELECT kind,period,report,created_at AS "createdAt" FROM osmiumvault.reports WHERE owner_id=$1 ORDER BY created_at DESC LIMIT 30',
      [actor.ownerId]);
    await this.recordAccess(actor,"read_reports");
    return rows;
  }

  async createWebhook(actor: Actor, destination: string) {
    const secret = randomBytes(32).toString("base64url");
    return this.transaction(actor,async db => {
      const { rows: [hook] } = await db.query(
        'INSERT INTO osmiumvault.webhooks(owner_id,destination,secret) VALUES ($1,$2,$3) RETURNING id,destination',
        [actor.ownerId,destination,secret]);
      await this.audit(db,actor,"create_webhook");
      return { ...hook,secret };
    });
  }

  async webhooks(actor: Actor) {
    const { rows } = await this.pool.query('SELECT id,destination,created_at AS "createdAt" FROM osmiumvault.webhooks WHERE owner_id=$1 ORDER BY created_at DESC',
      [actor.ownerId]);
    await this.recordAccess(actor,"list_webhooks");
    return rows;
  }

  async removeWebhook(actor: Actor, id: string) {
    return this.transaction(actor,async db => {
      const result = await db.query("DELETE FROM osmiumvault.webhooks WHERE owner_id=$1 AND id=$2",[actor.ownerId,id]);
      if (!result.rowCount) throw new Problem(404,"Webhook not found");
      await this.audit(db,actor,"remove_webhook");
    });
  }

  async updateKey(actor: Actor, id: string, grants?: Grants) {
    await this.transaction(actor, async db => {
      const key = await db.query(
        `UPDATE osmiumvault.tool_keys SET revoked_at=${grants ? "revoked_at" : "now()"}
         WHERE owner_id=$1 AND id=$2 AND revoked_at IS NULL`, [actor.ownerId, id]);
      if (!key.rowCount) throw new Problem(404, "Active tool key not found");
      if (grants) await this.replaceGrants(db, actor, id, grants);
      await this.audit(db, actor, grants ? "update_tool_grants" : "revoke_tool_key");
    });
  }

  async auditLog(actor: Actor, limit: number, before?: string) {
    const { rows } = await this.pool.query(
      `SELECT a.id::text,a.action,a.key_id AS "keyId",k.name AS "toolName",
       a.memory_ids AS "memoryIds",a.created_at AS "createdAt"
       FROM osmiumvault.audit_log a LEFT JOIN osmiumvault.tool_keys k ON k.id=a.key_id
       WHERE a.owner_id=$1 AND ($2::bigint IS NULL OR a.id<$2) ORDER BY a.id DESC LIMIT $3`,
      [actor.ownerId, before ?? null, limit]
    );
    await this.recordAccess(actor,"read_audit_log");
    return rows;
  }

  async health(actor: Actor, input: OverviewQuery & { staleDays: number }) {
    return this.transaction(actor, async db => {
      const result = await scanHealth(db,actor.ownerId,input.collectionId ?? null,input.staleDays,input.limit);
      const ids = [...new Set<string>([
        ...result.stale.map(item => item.memoryId),
        ...result.duplicates.flatMap(group => group.memoryIds),
        ...result.nearDuplicates.flatMap(pair => [pair.firstId, pair.secondId])
      ])];
      const {rows} = await db.query("SELECT id,title FROM osmiumvault.memories WHERE owner_id=$1 AND id=ANY($2::uuid[])", [actor.ownerId,ids]);
      await this.audit(db,actor,"hygiene",ids);
      return { ...result, titles: Object.fromEntries(rows.map(row => [row.id,row.title])) };
    });
  }

  async manualGraph(actor: Actor, collectionId?: string) {
    return this.transaction(actor, async db => {
      const { rows: nodes } = await db.query<{id: string; title: string}>(`
        SELECT id,title,collection_id AS "collectionId",archived_at AS "archivedAt"
        FROM osmiumvault.memories WHERE owner_id=$1 AND ($2::uuid IS NULL OR collection_id=$2)
        ORDER BY created_at,id`, [actor.ownerId,collectionId ?? null]);
      const { rows: links } = await db.query(`
        SELECT e.source_id AS source,e.target_id AS target
        FROM osmiumvault.memory_links e
        JOIN osmiumvault.memories a ON a.id=e.source_id AND a.owner_id=$1
        JOIN osmiumvault.memories b ON b.id=e.target_id AND b.owner_id=$1
        WHERE $2::uuid IS NULL OR (a.collection_id=$2 AND b.collection_id=$2)`, [actor.ownerId,collectionId ?? null]);
      await this.audit(db,actor,"graph",nodes.map(node => node.id));
      const visible = new Set(nodes.map(node => node.id));
      return { nodes,links: links.filter(link => visible.has(link.source) && visible.has(link.target)) };
    });
  }

  async changeGraphLink(actor: Actor, source: string, target: string, disconnect: boolean) {
    if (source.toLowerCase() === target.toLowerCase()) throw new Problem(400,"Choose two different memories");
    const [first,second] = [source.toLowerCase(),target.toLowerCase()].sort();
    await this.transaction(actor,async db => {
      const { rowCount } = await db.query(`
        SELECT id FROM osmiumvault.memories WHERE owner_id=$1 AND id=ANY($2::uuid[])
        ORDER BY id FOR KEY SHARE`, [actor.ownerId,[first,second]]);
      if (rowCount !== 2) throw new Problem(404,"Memory not found");
      if (disconnect) {
        await db.query("DELETE FROM osmiumvault.memory_links WHERE source_id=$1 AND target_id=$2",[first,second]);
      } else {
        await db.query("INSERT INTO osmiumvault.memory_links(source_id,target_id) VALUES ($1,$2) ON CONFLICT DO NOTHING",[first,second]);
      }
      await this.audit(db,actor,disconnect ? "disconnect_memories" : "connect_memories",[first,second]);
    });
  }

  async overview(actor: Actor, input: OverviewQuery, action: "graph" | "hygiene") {
    return this.transaction(actor, async db => {
      const { rows } = await db.query<Summary>(
        `SELECT m.id,m.title,m.tags,
          CASE WHEN $4='hygiene' THEN m.content ELSE '' END AS content,
          m.collection_id AS "collectionId",m.updated_at AS "updatedAt",
          ARRAY(SELECT e.entity FROM osmiumvault.memory_entities e WHERE e.memory_id=m.id ORDER BY e.entity) AS entities
         FROM osmiumvault.memories m WHERE m.owner_id=$1 AND ($2::uuid IS NULL OR m.collection_id=$2)
         AND m.archived_at IS NULL AND (m.expires_at IS NULL OR m.expires_at>now())
         ORDER BY m.updated_at DESC,m.id DESC LIMIT $3`,
        [actor.ownerId, input.collectionId ?? null, input.limit + 1, action]
      );
      const truncated = rows.length > input.limit;
      const entries = rows.slice(0, input.limit);
      await this.audit(db, actor, action, entries.map(entry => entry.id));
      return { entries, truncated };
    });
  }

  async import(actor: Actor, data: Transfer) {
    for (const entry of data.collections) guard([entry.name, entry.description]);
    for (const entry of data.memories) guard([entry.title ?? "", entry.summary ?? "", entry.content, ...entry.tags]);
    const history = new Map<string, NonNullable<Transfer["history"]>>();
    for (const version of data.history ?? []) {
      const { snapshot } = version;
      guard([snapshot.title,snapshot.summary,snapshot.content,...snapshot.tags]);
      const versions = history.get(version.memoryId) ?? [];
      versions.push(version);
      history.set(version.memoryId, versions);
    }
    return this.transaction(actor, async db => {
      const collections = new Map<string, string>();
      for (const entry of data.collections) {
        const { rows: [target] } = await db.query<{ id: string }>(
          `INSERT INTO osmiumvault.collections(owner_id,name,description) VALUES ($1,$2,$3)
           ON CONFLICT (owner_id,lower(name)) DO UPDATE SET name=osmiumvault.collections.name RETURNING id`,
          [actor.ownerId, entry.name, entry.description]
        );
        collections.set(entry.id, target.id);
      }
      const projects = new Map<string,string>();
      for (const entry of data.projects ?? []) {
        guard([entry.name,entry.description]);
        const { rows: [target] } = await db.query<{ id: string }>(
          `INSERT INTO osmiumvault.projects(owner_id,name,description) VALUES ($1,$2,$3)
           ON CONFLICT (owner_id,lower(name)) DO UPDATE SET name=osmiumvault.projects.name RETURNING id`,
          [actor.ownerId,entry.name,entry.description]);
        projects.set(entry.id,target.id);
      }
      const inserted = [];
      for (const entry of data.memories) {
        const existing = await db.query(
          "SELECT 1 FROM osmiumvault.memories WHERE id=$1 AND owner_id=$2",
          [entry.id, actor.ownerId]
        );
        if (existing.rowCount) continue;
        const { rows: [mapping] } = await db.query<{ memory_id: string }>(
          `INSERT INTO osmiumvault.imported_memories AS restored(owner_id,source_id,memory_id)
           VALUES ($1,$2,gen_random_uuid())
           ON CONFLICT (owner_id,source_id) DO UPDATE SET memory_id=excluded.memory_id
           WHERE NOT EXISTS (
             SELECT 1 FROM osmiumvault.memories m WHERE m.id=restored.memory_id AND m.owner_id=restored.owner_id
           )
           RETURNING memory_id`,
          [actor.ownerId, entry.id]
        );
        if (!mapping) continue;
        const collectionId = collections.get(entry.collectionId);
        await db.query(
          `INSERT INTO osmiumvault.memories(id,owner_id,collection_id,title,content,tags,created_at,updated_at,
             project_id,memory_type,summary,pinned,importance,expires_at,archived_at,revision)
           VALUES ($1,$2,$3,$4,$5,$6,COALESCE($7,now()),COALESCE($8,$7,now()),$9,$10,$11,$12,$13,$14,$15,$16)`,
          [mapping.memory_id, actor.ownerId, collectionId, entry.title ?? excerpt(entry.content,100), entry.content, entry.tags,
            entry.createdAt ?? null, entry.updatedAt ?? null, entry.projectId ? projects.get(entry.projectId) ?? null : null,
            entry.type ?? "fact",entry.summary ?? excerpt(entry.content,400),entry.pinned ?? false,
            entry.importance ?? 0,entry.expiresAt ?? null,entry.archivedAt ?? null,entry.revision ?? 1]
        );
        const versions = (history.get(entry.id) ?? []).map(version => ({
          revision: version.revision,
          created_at: version.createdAt,
          snapshot: {
            ...version.snapshot,
            collectionId: collections.get(version.snapshot.collectionId) ?? collectionId,
            projectId: version.snapshot.projectId ? projects.get(version.snapshot.projectId) ?? null : null
          }
        }));
        if (versions.length) {
          await db.query(`INSERT INTO osmiumvault.memory_versions(memory_id,revision,created_at,snapshot)
            SELECT $1,revision,created_at,snapshot
            FROM jsonb_to_recordset($2::jsonb) AS v(revision int,created_at timestamptz,snapshot jsonb)`,
            [mapping.memory_id,JSON.stringify(versions)]);
        }
        inserted.push(mapping.memory_id);
      }
      if (inserted.length) await this.flagConflicts(db, actor, inserted);
      await this.audit(db, actor, "import_memories", inserted);
      return { imported: inserted.length, skipped: data.memories.length - inserted.length, memoryIds: inserted };
    });
  }

  async export(actor: Actor) {
    return this.transaction(actor, async db => {
      const collections = await db.query(
        'SELECT id,name,description,created_at AS "createdAt" FROM osmiumvault.collections WHERE owner_id=$1 ORDER BY id', [actor.ownerId]);
      const memories = await db.query<StoredMemory>(
        `SELECT ${memoryColumns} FROM osmiumvault.memories m WHERE owner_id=$1 ORDER BY m.created_at, m.id`, [actor.ownerId]);
      await this.audit(db, actor, "export_memories", memories.rows.map(row => row.id));
      const projects = await db.query('SELECT id,name,description,created_at AS "createdAt" FROM osmiumvault.projects WHERE owner_id=$1 ORDER BY id',
        [actor.ownerId]);
      const history = await db.query(`SELECT h.memory_id AS "memoryId",h.revision,h.created_at AS "createdAt",h.snapshot
        FROM osmiumvault.memory_versions h JOIN osmiumvault.memories m ON m.id=h.memory_id WHERE m.owner_id=$1
        ORDER BY h.memory_id,h.revision`, [actor.ownerId]);
      return { version: 1, collections: collections.rows, projects: projects.rows, memories: memories.rows,history:history.rows };
    });
  }
}






