import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import type { Pool } from "pg";
import { z } from "zod";
import { openAiCapture } from "./capture.js";
import { Problem } from "./input.js";

export class AiPaused extends Problem {
  constructor() {
    super(409, "OpenAI is paused. Check your key and credits in Review inbox.");
  }
}

export class AccountAI {
  private master?: Buffer;

  constructor(private pool: Pool, secret: string | undefined, private model: string,
    private request: typeof fetch = fetch) {
    if (secret) {
      if (!/^[a-f0-9]{64}$/i.test(secret)) throw new Error("BYOK_MASTER_KEY must be 32 hex-encoded bytes");
      this.master = Buffer.from(secret, "hex");
    }
  }

  async status(owner: string) {
    const { rows } = await this.pool.query("SELECT status FROM osmiumvault.openai_keys WHERE owner_id=$1", [owner]);
    return { available: !!this.master, connected: !!rows.length,
      status: this.master ? rows[0]?.status ?? "off" : "unavailable" };
  }

  async change(owner: string, key?: string) {
    const db = await this.pool.connect();
    try {
      await db.query("BEGIN");
      if (key) {
        if (!this.master) throw new Problem(503, "Key storage is unavailable");
        const nonce = randomBytes(12);
        const cipher = createCipheriv("aes-256-gcm", this.master, nonce);
        cipher.setAAD(Buffer.from(owner));
        const data = Buffer.concat([cipher.update(key), cipher.final()]);
        const sealed = Buffer.concat([nonce, cipher.getAuthTag(), data]).toString("base64");
        await db.query(`INSERT INTO osmiumvault.openai_keys(owner_id,sealed) VALUES ($1,$2)
          ON CONFLICT(owner_id) DO UPDATE SET sealed=excluded.sealed,generation=excluded.generation,status='enabled'`,
          [owner, sealed]);
      } else {
        await db.query("DELETE FROM osmiumvault.openai_keys WHERE owner_id=$1", [owner]);
      }
      await db.query("INSERT INTO osmiumvault.audit_log(owner_id,action) VALUES ($1,$2)",
        [owner, key ? "configure_openai" : "disconnect_openai"]);
      await db.query("COMMIT");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    } finally {
      db.release();
    }
  }

  async resolve(owner: string, generation?: string | null) {
    if (!this.master || generation === null) return;
    const { rows: [row] } = await this.pool.query(`SELECT sealed,generation FROM osmiumvault.openai_keys
      WHERE owner_id=$1 AND status='enabled' AND ($2::uuid IS NULL OR generation=$2)`, [owner, generation]);
    if (!row) return;
    const data = Buffer.from(row.sealed, "base64");
    const decipher = createDecipheriv("aes-256-gcm", this.master, data.subarray(0,12));
    decipher.setAAD(Buffer.from(owner));
    decipher.setAuthTag(data.subarray(12,28));
    let key: string;
    try {
      key = Buffer.concat([decipher.update(data.subarray(28)), decipher.final()]).toString();
    } catch {
      return;
    }

    const send: typeof fetch = async (url, options) => {
      const response = await this.request(url, { ...options, redirect: "error" });
      if (response.ok) return response;
      const body = await response.json().catch(() => null);
      const credits = ["insufficient_quota","credit_balance_exhausted","billing_hard_limit_reached"]
        .includes(body?.error?.code ?? body?.error?.type);
      if (credits || response.status === 402 || response.status === 401 || response.status === 403) {
        await this.pool.query("UPDATE osmiumvault.openai_keys SET status=$3 WHERE owner_id=$1 AND generation=$2",
          [owner, row.generation, credits || response.status === 402 ? "credits" : "invalid"]);
        throw new AiPaused();
      }
      throw new Error("OpenAI request failed");
    };
    return {
      generation: row.generation,
      capture: openAiCapture(key, this.model, send),
      embed: async (input: string) => {
        const response = await send("https://api.openai.com/v1/embeddings", {
          method: "POST",
          headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
          body: JSON.stringify({ model: "text-embedding-3-small", input }),
          signal: AbortSignal.timeout(3500)
        });
        return z.object({ data: z.array(z.object({ embedding: z.array(z.number()).length(1536) })).min(1) })
          .parse(await response.json()).data[0].embedding;
      }
    };
  }
}
