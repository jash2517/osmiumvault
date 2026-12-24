import { AccountAI, AiPaused } from "./byok.js";
import { randomUUID, timingSafeEqual } from "node:crypto";
import express, { type Request } from "express";
import cors from "cors";
import { rateLimit } from "express-rate-limit";
import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";
import { Problem, changes, collection, context, grants, guard, id, memory, search, toolKey } from "./input.js";
import { serveMcp } from "./mcp.js";
import { captureInput, captureResult, type Capture } from "./capture.js";
import { overviewQuery, transfer } from "./review.js";
import { clientId, verifiedClaims, type ConnectorOAuth } from "./oauth.js";
import { uploadedTranscripts } from "./vendor-upload.js";
import { vendor, vendorTranscripts } from "./vendor-import.js";
import { Vault } from "./vault.js";

type Auth = Pick<SupabaseClient["auth"], "getUser" | "signUp" | "signInWithPassword" | "signInWithIdToken" | "refreshSession" | "admin">;
export function bearer(req: Request) {
  const token = /^Bearer ([^\s]+)$/i.exec(req.get("authorization") ?? "")?.[1];
  if (!token) throw new Problem(401, "Bearer token required");
  return token;
}

const consentInput = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("approve"), grants }),
  z.object({ decision: z.literal("deny") })
]);

// User metadata is presentation-only and never determines authorization.
const preferences = z.object({
  defaultType: memory.shape.type.default("fact"),
  defaultCollection: id.nullable().default(null),
  density: z.enum(["comfortable", "compact"]).default("comfortable"),
  staleDays: z.number().int().min(1).max(3650).default(90),
  onboardingDone: z.boolean().default(false)
});

const credentials = z.object({ email: z.email().max(254), password: z.string().min(8).max(128) });
const tokens = z.object({ token: z.string().min(1).max(8192), nonce: z.string().min(16).max(256) });
const auditQuery = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(30),
  before: z.string().regex(/^[1-9][0-9]{0,18}$/).refine(value => BigInt(value) <= 9223372036854775807n).optional()
});

export function appFor(vault: Vault, auth: () => Auth, config: {
  metricsToken?: string; metrics?: () => Promise<object>; webhookDestinations?: ReadonlySet<string>;
  savePreferences?: (token: string, settings: z.infer<typeof preferences>) => Promise<void>;
  ai?: AccountAI; oauth?: ConnectorOAuth; capture?: Capture; webOrigin: string; mcpOrigins: string[]; proxyHops: number; ready: () => Promise<unknown>;
}) {
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", config.proxyHops);
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.set("X-Request-Id",requestId);
    const start = Date.now();
    res.on("finish",() => {
      if (res.statusCode>=500) console.error(JSON.stringify({ level:"error",event:"http_failure",requestId,
        method:req.method,status:res.statusCode,durationMs:Date.now()-start }));
    });
    res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
    next();
  });
  app.use("/v1", cors({ origin: config.webOrigin, methods: ["GET", "POST", "PUT", "PATCH", "DELETE"],
    allowedHeaders: ["Authorization", "Content-Type"] }));
  app.use("/v1", rateLimit({ windowMs: 60000, limit: 240 }));
  app.use("/v1/auth", rateLimit({ windowMs: 60000, limit: 20 }));
  app.use("/mcp", rateLimit({ windowMs: 60000, limit: 120 }), (req, _res, next) => {
    const origin = req.get("origin");
    if (origin && !config.mcpOrigins.includes(origin)) throw new Problem(403, "MCP origin is forbidden");
    next();
  });
  const parseBody = express.json({ limit: "160kb" });
  app.use((req, res, next) => {
    if (req.method === "POST" && /^\/v1\/import\/(json|chatgpt|claude|gemini)\/?$/i.test(req.path)) next();
    else parseBody(req, res, next);
  });

  app.get("/health", (_req, res) => { res.json({ status: "ok" }); });
  if (config.metricsToken && config.metrics) {
    const token = Buffer.from(config.metricsToken);
    app.get("/metrics", async (req,res) => {
      const provided = Buffer.from(bearer(req));
      if (provided.length!==token.length || !timingSafeEqual(provided,token)) throw new Problem(401,"Invalid metrics credential");
      res.json(await config.metrics!());
    });
  }
  app.get("/ready", async (_req, res) => {
    try { await config.ready(); res.json({ status: "ready" }); }
    catch { res.status(503).json({ status: "unavailable" }); }
  });
  app.post("/v1/auth/register", async (req, res) => {
    const { data, error } = await auth().signUp({
      ...credentials.parse(req.body),
      options: { emailRedirectTo: new URL("/login", config.webOrigin).href }
    });
    if (error) throw new Problem(400, "Registration failed");
    res.status(201).json({ session: data.session, confirmationRequired: !data.session });
  });
  app.post("/v1/auth/login", async (req, res) => {
    const { data, error } = await auth().signInWithPassword(credentials.parse(req.body));
    if (error) throw new Problem(401, "Sign-in failed");
    res.json({ session: data.session });
  });
  app.post("/v1/auth/google", async (req, res) => {
    const { data, error } = await auth().signInWithIdToken({ provider: "google", ...tokens.parse(req.body) });
    if (error) throw new Problem(401, "Google sign-in failed");
    res.json({ session: data.session });
  });
  app.post("/v1/auth/refresh", async (req, res) => {
    const { refreshToken } = z.object({ refreshToken: z.string().min(1).max(8192) }).parse(req.body);
    const { data, error } = await auth().refreshSession({ refresh_token: refreshToken });
    if (error) throw new Problem(401, "Session refresh failed");
    res.json({ session: data.session });
  });

  const api = express.Router();
  api.use(async (req, res, next) => {
    const token = bearer(req);
    const { data, error } = await auth().getUser(token);
    if (error || !data.user) throw new Problem(401, "Invalid user session");
    const claims = verifiedClaims(token);
    if (claims.sub !== data.user.id) throw new Problem(401, "Invalid user session");
    if (claims.client_id) throw new Problem(403, "Connector sessions are scoped to MCP");
    res.locals.actor = { ownerId: data.user.id };
    await vault.accountRequest(res.locals.actor);
    const parsed = preferences.safeParse(data.user.user_metadata?.osmiumvault);
    res.locals.user = { id: data.user.id, email: data.user.email,
      preferences: parsed.success ? parsed.data : preferences.parse({}) };
    next();
  });

  api.post("/auth/logout", async (req, res) => {
    const { error } = await auth().admin.signOut(bearer(req), "local");
    if (error) throw new Problem(502, "Session logout failed");
    res.sendStatus(204);
  });
  api.put("/preferences", async (req, res) => {
    const updated = preferences.strict().parse(req.body);
    if (!config.savePreferences) throw new Problem(503, "Account preferences are unavailable");
    if (updated.defaultCollection && !(await vault.collections(res.locals.actor))
      .some(item => item.id === updated.defaultCollection)) throw new Problem(404, "Collection not found");
    await config.savePreferences(bearer(req), updated);
    await vault.recordAccess(res.locals.actor, "update_preferences");
    res.json(updated);
  });
  api.get("/me", async (_req, res) => {
    await vault.recordAccess(res.locals.actor,"read_profile");
    res.json(res.locals.user);
  });
  app.post("/v1/quick-capture", async (req,res,next) => {
    const credential = bearer(req);
    if (!credential.startsWith("ovk_")) { next("route"); return; }
    const actor = await vault.toolActor(credential);
    await vault.accountRequest(actor);
    res.status(201).json(await vault.save(actor,memory.parse(req.body)));
  });
  app.get("/v1/quick-search", async (req,res) => {
    const actor = await vault.toolActor(bearer(req));
    await vault.accountRequest(actor);
    res.json(await vault.list(actor,search.parse(req.query)));
  });
  api.post("/quick-capture", async (req,res) => {
    res.status(201).json(await vault.save(res.locals.actor,memory.parse(req.body)));
  });
  api.get("/usage", async (_req,res) => { res.json(await vault.usage(res.locals.actor)); });
  api.post("/tool-keys/:id/rotate", async (req,res) => {
    res.json(await vault.rotateKey(res.locals.actor,id.parse(req.params.id)));
  });
  api.post("/privacy/delete-all", async (req,res) => {
    z.literal("DELETE ALL MEMORIES").parse(req.body?.confirmation);
    res.json(await vault.deleteAll(res.locals.actor));
  });
  async function requireCapture(owner: string) {
    const capture = (await config.ai?.resolve(owner))?.capture ?? config.capture;
    if (!capture) {
      if (config.ai) throw new AiPaused();
      throw new Problem(503, "Chat capture is not configured");
    }
    return capture;
  }

  if (config.ai) {
    const ai = config.ai;
    api.put("/settings/openai", async (req,res) => {
      const key = z.string().trim().regex(/^sk-[A-Za-z0-9_-]{20,500}$/).parse(req.body?.key);
      await ai.change(res.locals.actor.ownerId, key);
      res.json({ saved: true });
    });
    api.delete("/settings/openai", async (_req,res) => {
      await ai.change(res.locals.actor.ownerId);
      res.json({ removed: true });
    });
  }
  api.post("/embeddings/backfill", async (_req,res) => {
    if (config.ai) await requireCapture(res.locals.actor.ownerId);
    res.status(202).json(await vault.backfill(res.locals.actor)); });
  api.get("/reports", async (_req,res) => { res.json(await vault.reports(res.locals.actor)); });
  api.get("/capture/inbox", async (_req,res) => { res.json(await vault.inbox(res.locals.actor)); });
  api.get("/capture/jobs", async (_req,res) => {
    const ai = await config.ai?.status(res.locals.actor.ownerId);
    res.json({ ai, extractionEnabled: ai ? ai.status === "enabled" : Boolean(config.capture), jobs: await vault.captureJobs(res.locals.actor) });
  });
  api.post("/capture/inbox/:id", async (req,res) => {
    const decision = z.enum(["accept","dismiss"]).parse(req.body?.decision);
    res.json(await vault.reviewCapture(res.locals.actor,id.parse(req.params.id),decision==="accept"));
  });
  api.post("/capture/queue", async (req,res) => {
    await requireCapture(res.locals.actor.ownerId);
    const input = captureInput.extend({ collectionId:id,requestId:z.string().trim().min(1).max(100) }).parse(req.body);
    res.status(202).json(await vault.queueCapture(res.locals.actor,input.collectionId,input.chat,input.requestId));
  });
  api.get("/webhooks", async (_req,res) => { res.json(await vault.webhooks(res.locals.actor)); });
  api.post("/webhooks", async (req,res) => {
    const destination = z.url().parse(req.body?.destination);
    if (!config.webhookDestinations?.has(destination)) throw new Problem(422,"Webhook destination is not configured");
    res.status(201).json(await vault.createWebhook(res.locals.actor,destination));
  });
  api.delete("/webhooks/:id", async (req,res) => {
    await vault.removeWebhook(res.locals.actor,id.parse(req.params.id));
    res.sendStatus(204);
  });
  api.get("/collections", async (_req, res) => { res.json(await vault.collections(res.locals.actor)); });
  api.post("/collections", async (req, res) => {
    res.status(201).json(await vault.saveCollection(res.locals.actor, collection.parse(req.body)));
  });
  api.put("/collections/:id", async (req, res) => {
    res.json(await vault.saveCollection(res.locals.actor, collection.parse(req.body), id.parse(req.params.id)));
  });
  api.delete("/collections/:id", async (req, res) => {
    await vault.removeCollection(res.locals.actor, id.parse(req.params.id));
    res.sendStatus(204);
  });
  api.get("/projects", async (_req, res) => { res.json(await vault.projects(res.locals.actor)); });
  api.post("/projects", async (req, res) => {
    res.status(201).json(await vault.saveProject(res.locals.actor, collection.parse(req.body)));
  });
  api.put("/projects/:id", async (req, res) => {
    res.json(await vault.saveProject(res.locals.actor, collection.parse(req.body), id.parse(req.params.id)));
  });
  api.delete("/projects/:id", async (req, res) => {
    await vault.removeProject(res.locals.actor, id.parse(req.params.id));
    res.sendStatus(204);
  });
  api.post("/context", async (req, res) => {
    res.json(await vault.contextPack(res.locals.actor, context.parse(req.body)));
  });
  api.get("/conflicts", async (_req, res) => { res.json(await vault.conflicts(res.locals.actor)); });
  api.patch("/conflicts/:id", async (req, res) => {
    const status = z.enum(["dismissed","resolved"]).parse(req.body?.status);
    await vault.resolveConflict(res.locals.actor, id.parse(req.params.id), status);
    res.sendStatus(204);
  });
  api.post("/memories/:id/archive", async (req, res) => {
    res.json(await vault.archive(res.locals.actor, id.parse(req.params.id), true));
  });
  api.post("/memories/:id/restore", async (req, res) => {
    res.json(await vault.archive(res.locals.actor, id.parse(req.params.id), false));
  });
  api.get("/memories/:id/versions", async (req, res) => {
    res.json(await vault.versions(res.locals.actor, id.parse(req.params.id)));
  });
  api.post("/memories/:id/undo", async (req, res) => {
    const revision = z.number().int().positive().max(2147483647).parse(req.body?.revision);
    res.json(await vault.undo(res.locals.actor, id.parse(req.params.id), revision));
  });
  api.post("/memories/:id/merge", async (req, res) => {
    res.json(await vault.merge(res.locals.actor, id.parse(req.params.id), id.parse(req.body?.sourceId)));
  });
  api.get("/memories/:id/related", async (req, res) => {
    res.json(await vault.related(res.locals.actor, id.parse(req.params.id)));
  });
  api.get("/memories", async (req, res) => { res.json(await vault.list(res.locals.actor, search.parse(req.query))); });
  api.post("/memories", async (req, res) => { res.status(201).json(await vault.save(res.locals.actor, memory.parse(req.body))); });
  api.get("/memories/:id", async (req, res) => { res.json(await vault.get(res.locals.actor, id.parse(req.params.id))); });
  api.patch("/memories/:id", async (req, res) => {
    res.json(await vault.edit(res.locals.actor, id.parse(req.params.id), changes.parse(req.body)));
  });
  api.delete("/memories/:id", async (req, res) => {
    await vault.remove(res.locals.actor, id.parse(req.params.id));
    res.sendStatus(204);
  });
  api.get("/tool-keys", async (_req, res) => { res.json(await vault.keys(res.locals.actor)); });
  api.post("/tool-keys", async (req, res) => {
    const input = toolKey.parse(req.body);
    res.status(201).json(await vault.createKey(res.locals.actor, input.name, input.grants));
  });
  api.put("/tool-keys/:id/grants", async (req, res) => {
    await vault.updateKey(res.locals.actor, id.parse(req.params.id), grants.parse(req.body));
    res.sendStatus(204);
  });
  api.delete("/tool-keys/:id", async (req, res) => {
    await vault.updateKey(res.locals.actor, id.parse(req.params.id));
    res.sendStatus(204);
  });
  api.get("/audit", async (req, res) => {
    const { limit, before } = auditQuery.parse(req.query);
    res.json(await vault.auditLog(res.locals.actor, limit, before));
  });
  api.get("/export/:format", async (req, res) => {
    const format = z.enum(["json", "md"]).parse(req.params.format);
    const data = await vault.export(res.locals.actor);
    res.attachment("osmiumvault." + format);
    if (format === "json") { res.json(data); return; }
    const lines = ["# OsmiumVault export", ""];
    for (const entry of data.collections) {
      lines.push("## " + entry.name.replace(/[\r\n]+/g, " "), entry.description, "");
      for (const item of data.memories.filter(item => item.collectionId === entry.id)) {
        lines.push("### " + item.title.replace(/[\r\n]+/g, " "), "Tags: " + item.tags.join(", "), "", item.content, "");
      }
    }
    res.type("text/markdown").send(lines.join("\n"));
  });
  api.get("/graph", async (req, res) => {
    res.json(await vault.manualGraph(res.locals.actor, id.optional().parse(req.query.collectionId)));
  });
  const graphLink = z.object({ source: id, target: id });
  api.put("/graph/links", async (req, res) => {
    const { source,target } = graphLink.parse(req.body);
    await vault.changeGraphLink(res.locals.actor,source,target,false);
    res.sendStatus(204);
  });
  api.delete("/graph/links", async (req, res) => {
    const { source,target } = graphLink.parse(req.body);
    await vault.changeGraphLink(res.locals.actor,source,target,true);
    res.sendStatus(204);
  });
  api.get("/hygiene", async (req, res) => {
    const options = overviewQuery.extend({ staleDays: z.coerce.number().int().min(1).max(3650).default(90) })
      .parse(req.query);
    res.json({ ...await vault.health(res.locals.actor,options),staleDays:options.staleDays });
  });
  api.post("/import/json", express.json({ limit: "16mb" }), async (req, res) => {
    res.status(201).json(await vault.import(res.locals.actor, transfer.parse(req.body)));
  });
  api.post("/import/:vendor", express.json({ limit:"16mb" }),
    express.raw({ type:["application/zip","text/html"], limit:"16mb", inflate:false }), async (req,res) => {
    await requireCapture(res.locals.actor.ownerId);
    const source = vendor.parse(req.params.vendor);
    if (Buffer.isBuffer(req.body)) {
      const { collectionId,requestId } = z.object({ collectionId:id,requestId:z.string().trim().min(1).max(100) }).parse(req.query);
      const { transcripts, ...attachments } = await uploadedTranscripts(source,req.body,req.is("text/html") ? "html" : "zip");
      res.status(202).json({ ...await vault.queueImport(res.locals.actor,collectionId,transcripts,requestId),...attachments });
      return;
    }
    const { collectionId,requestId,exportData } = z.object({ collectionId:id,requestId:z.string().trim().min(1).max(100),
      exportData:z.unknown() }).parse(req.body);
    const transcripts = vendorTranscripts(source,exportData);
    res.status(202).json(await vault.queueImport(res.locals.actor,collectionId,transcripts,requestId));
  });
  api.post("/capture/preview", async (req, res) => {
    const capture = await requireCapture(res.locals.actor.ownerId);
    const { chat } = captureInput.parse(req.body);
    guard([chat]);
    try {
      const result = captureResult.parse(await capture(chat));
      const suggestions = result.suggestions.filter(entry => {
        try { guard([entry.title, entry.content, ...entry.tags]); return true; }
        catch { return false; }
      });
      await vault.recordAccess(res.locals.actor,"preview_capture");
      res.json({ suggestions });
    } catch (error) {
      if (error instanceof AiPaused) throw error;
      throw new Problem(502, "Chat capture could not produce suggestions");
    }
  });

  const oauth = config.oauth;
  if (oauth) {
    app.get("/.well-known/oauth-protected-resource/mcp", (_req, res) => {
      res.json({ resource: oauth.resource, authorization_servers: [oauth.issuer],
        bearer_methods_supported: ["header"] });
    });
    api.get("/oauth/authorizations/:id", async (req, res) => {
      res.json(await oauth.authorization(bearer(req), id.parse(req.params.id)));
    });
    api.post("/oauth/authorizations/:id", async (req, res) => {
      const authorizationId = id.parse(req.params.id);
      const input = consentInput.parse(req.body);
      const token = bearer(req);
      const details = z.object({
        client: z.object({ id: clientId, name: z.string().nullable().optional() }),
        user: z.object({ id })
      }).safeParse(await oauth.authorization(token, authorizationId));
      if (!details.success || details.data.user.id !== res.locals.actor.ownerId) {
        throw new Problem(409, "OAuth request no longer requires consent");
      }
      // Approve upstream first. A missing local grant denies MCP even if the client has an upstream token.
      const result = await oauth.authorization(token, authorizationId, input.decision);
      if (input.decision === "approve") {
        await vault.connectOAuth(res.locals.actor, details.data.client.id,
          details.data.client.name?.slice(0, 100) || "OAuth connector", input.grants);
      }
      res.json(result);
    });
    api.put("/oauth/connections/:clientId", async (req, res) => {
      const input = toolKey.parse(req.body);
      res.json(await vault.connectOAuth(res.locals.actor, clientId.parse(req.params.clientId), input.name, input.grants));
    });
  }
  app.use("/v1", api);

  app.all("/mcp", async (req, res) => {
    if (req.method !== "POST") {
      res.set("Allow", "POST").status(405).json({ jsonrpc: "2.0", id: null,
        error: { code: -32000, message: "Method not allowed" } });
      return;
    }
    const token = bearer(req);
    let actor;
    if (!oauth || token.startsWith("ovk_")) {
      actor = await vault.toolActor(token);
    } else {
      const { data, error } = await auth().getUser(token);
      if (error || !data.user) throw new Problem(401, "Invalid connector session");
      const claims = verifiedClaims(token);
      const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
      if (claims.sub !== data.user.id || !claims.client_id || claims.iss !== oauth.issuer || !audiences.includes(oauth.resource)) {
        throw new Problem(401, "Connector token does not authorize this MCP resource");
      }
      actor = await vault.oauthActor(data.user.id, claims.client_id);
    }
    await vault.accountRequest(actor);
    await serveMcp(req, res, vault, actor);
  });

  app.use((_req, res) => { res.status(404).json({ error: "Route not found" }); });
  const errors: express.ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent) { next(error); return; }
    let status = 500;
    let message = "Internal server error";
    if (error instanceof Problem) { status = error.status; message = error.message; }
    else if (error instanceof z.ZodError) { status = 400; message = "Invalid request"; }
    else if (error.type === "entity.parse.failed") { status = 400; message = "Invalid JSON"; }
    else if (error.type === "entity.too.large") { status = 413; message = "Request too large"; }
    else if (error.code === "23503") { status = 409; message = "This item is still in use. Move or unlink its memories, including archived ones, before deleting it."; }
    else if (["23001", "23503", "23505", "40001", "40P01"].includes(error.code)) {
      status = 409; message = "Operation conflicts with current vault state";
    } else console.error("Request failed", error.code ?? "unexpected");
    if (status === 401 && req.path === "/mcp") res.set("WWW-Authenticate", oauth ? `Bearer resource_metadata="${oauth.metadata}"` : "Bearer");
    res.status(status).json({ error: message });
  };
  app.use(errors);
  return app;
}




