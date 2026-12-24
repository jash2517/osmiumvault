import { setTimeout as delay } from "node:timers/promises";
import { createClient } from "@supabase/supabase-js";
import pg from "pg";
import { z } from "zod";
import { Problem } from "./input.js";
import { appFor } from "./app.js";
import { connectorOAuth } from "./oauth.js";
import { AccountAI } from "./byok.js";
import { Vault } from "./vault.js";
import { Worker } from "./worker.js";

const config = z.object({
  PORT: z.coerce.number().int().positive().max(65535).default(3001),
  DATABASE_URL: z.string().min(1),
  SUPABASE_URL: z.url(),
  SUPABASE_PUBLISHABLE_KEY: z.string().min(1),
  WEB_ORIGIN: z.url().default("http://localhost:3000"),
  MCP_ALLOWED_ORIGINS: z.string().default(""),
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
  BYOK_MASTER_KEY: z.string().optional(),
  OPENAI_CAPTURE_MODEL: z.string().optional(),
  MCP_PUBLIC_URL: z.string().optional(),
  DAILY_VAULT_REQUESTS: z.coerce.number().int().positive().max(1000000).default(2000),
  WORKER_MODE: z.enum(["embedded","standalone","disabled"]).default("embedded"),
  WEBHOOK_DESTINATIONS: z.string().default(""),
  METRICS_TOKEN: z.string().refine(value => value.length===0 || value.length>=32,"Metrics token must contain at least 32 characters").optional()
}).parse(process.env);
const pool = new pg.Pool({ connectionString: config.DATABASE_URL, connectionTimeoutMillis: 5000 });
pool.on("error", error => console.error("Idle database connection failed", (error as NodeJS.ErrnoException).code ?? "unexpected"));
const auth = () => createClient(config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
}).auth;
const ai = new AccountAI(pool, config.BYOK_MASTER_KEY, config.OPENAI_CAPTURE_MODEL || "gpt-5.4-mini");
const destinations = new Set(config.WEBHOOK_DESTINATIONS.split(",").map(value => value.trim()).filter(Boolean).map(value => {
  const url = new URL(value);
  if (url.protocol!=="https:" || url.username || url.password || url.hash) throw new Error("Webhook destinations must use HTTPS");
  return url.href;
}));
const worker = new Worker(pool,{ ai,webhookDestinations:destinations });
let stopping = false;
async function runWorker() {
  let scheduledAt = 0;
  while (!stopping) {
    try {
      if (Date.now()>=scheduledAt) {
        await worker.reap();
        await worker.schedule();
        scheduledAt = Date.now()+60000;
      }
      if (!(await worker.step())) await delay(1000);
    } catch {
      console.error(JSON.stringify({ level:"error",event:"worker_poll_failed" }));
      await delay(5000);
    }
  }
}
const workerRun = config.WORKER_MODE==="disabled" ? Promise.resolve() : runWorker();

const app = appFor(new Vault(pool, undefined,{ ai, asyncEmbedding:true,requestsPerDay:config.DAILY_VAULT_REQUESTS }), auth, {
  async savePreferences(token, settings) {
    const response = await fetch(new URL("/auth/v1/user", config.SUPABASE_URL), {
      method: "PUT", redirect: "error", signal: AbortSignal.timeout(10000),
      headers: { apikey: config.SUPABASE_PUBLISHABLE_KEY, Authorization: "Bearer " + token,
        "Content-Type": "application/json" },
      body: JSON.stringify({ data: { osmiumvault: settings } })
    });
    if (!response.ok) throw new Problem(response.status === 401 ? 401 : 502, "Could not save account preferences");
  },
  oauth: config.MCP_PUBLIC_URL ? connectorOAuth(config.MCP_PUBLIC_URL, config.SUPABASE_URL, config.SUPABASE_PUBLISHABLE_KEY) : undefined,
  ai,
  webhookDestinations:destinations,metricsToken:config.METRICS_TOKEN,
  metrics: async () => {
    const { rows } = await pool.query(`SELECT kind,status,count(*)::int AS count,
      count(*) FILTER (WHERE status='queued' AND available_at<now()-interval '5 minutes')::int AS overdue
      FROM osmiumvault.jobs GROUP BY kind,status ORDER BY kind,status`);
    const degraded = rows.some(row => row.status==="failed" || row.overdue>0);
    return { status: degraded ? "degraded" : "ok",jobs:rows,uptimeSeconds:process.uptime() };
  },
  webOrigin: new URL(config.WEB_ORIGIN).origin,
  mcpOrigins: config.MCP_ALLOWED_ORIGINS.split(",").map(value => value.trim()).filter(Boolean)
    .map(value => new URL(value).origin),
  proxyHops: config.TRUST_PROXY_HOPS,
  ready: () => pool.query("SELECT m.embedding,m.revision,j.status,j.ai_generation,k.generation,g.source_id FROM osmiumvault.memories m,osmiumvault.jobs j,osmiumvault.openai_keys k,osmiumvault.memory_links g LIMIT 0")
});
const server = config.WORKER_MODE==="standalone" ? undefined :
  app.listen(config.PORT, () => console.log("OsmiumVault backend listening on", config.PORT));
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    if (stopping) return;
    stopping = true;
    const closed = server ? new Promise<void>(resolve => { server.close(() => resolve()); }) : Promise.resolve();
    void Promise.all([workerRun,closed]).then(() => pool.end());
  });
}
