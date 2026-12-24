import { ZipFile } from "yazl";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { appFor } from "../src/app.js";
import { Vault } from "../src/vault.js";
import { Worker } from "../src/worker.js";

test("REST and MCP share memory, permissions, search and auditing", async t => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  await db.exec(`CREATE SCHEMA vault;
    CREATE TABLE vault.provider_owned (label text PRIMARY KEY);
    INSERT INTO vault.provider_owned VALUES ('provider data');`);
  for (const file of ["001_core.sql", "002_vectors.sql", "003_connections_import.sql", "004_memory_lifecycle.sql", "005_operations.sql", "006_byok.sql", "007_manual_graph.sql"]) {
    await db.exec(await readFile(new URL("../migrations/" + file, import.meta.url), "utf8"));
    if (file === "003_connections_import.sql") {
      await db.exec(`INSERT INTO osmiumvault.collections(id,owner_id,name)
        VALUES ('66666666-6666-4666-8666-666666666666','77777777-7777-4777-8777-777777777777','Legacy');
        INSERT INTO osmiumvault.memories(owner_id,collection_id,title,content)
        VALUES ('77777777-7777-4777-8777-777777777777','66666666-6666-4666-8666-666666666666','Old decision','Migrated content')`);
    }
  }
  const migrated = await db.query<{ memory_type:string; summary:string; project_id:string }>(
    "SELECT memory_type,summary,project_id FROM osmiumvault.memories WHERE title='Old decision'");
  assert.deepEqual(migrated.rows[0],{
    memory_type:"fact",summary:"Migrated content",project_id:"66666666-6666-4666-8666-666666666666"
  });
  const provider = await db.query("SELECT label FROM vault.provider_owned");
  assert.deepEqual(provider.rows, [{ label: "provider data" }]);
  const providerTables = await db.query("SELECT tablename FROM pg_tables WHERE schemaname = 'vault'");
  assert.deepEqual(providerTables.rows, [{ tablename: "provider_owned" }]);
  await db.exec("CREATE ROLE anon; CREATE ROLE authenticated; CREATE ROLE supabase_auth_admin");
  await db.exec(await readFile(new URL("../ops/supabase-oauth-hook.sql", import.meta.url), "utf8"));
  const first = "11111111-1111-4111-8111-111111111111";
  const second = "22222222-2222-4222-8222-222222222222";
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release() {} }) };
  const embed = async () => [1, ...Array<number>(1535).fill(0)];
  const vault = new Vault(pool as never, embed);
  const issuer = "https://test.supabase.co/auth/v1";
  const resource = "https://vault.example/mcp";
  const connectorId = "33333333-3333-4333-8333-333333333333";
  await db.query("INSERT INTO osmiumvault.oauth_settings(resource_url) VALUES ($1)", [resource]);
  const hook = async () => {
    const result = await db.query<{ output: { claims: { aud: string } } }>(
      "SELECT public.osmiumvault_access_token($1) AS output",
      [{ user_id: first, client_id: connectorId, claims: { aud: "authenticated", client_id: connectorId } }]
    );
    return result.rows[0].output.claims.aud;
  };
  const authId = "44444444-4444-4444-8444-444444444444";
  const session = (owner: string, additional = {}) =>
    "stub." + Buffer.from(JSON.stringify({ sub: owner, ...additional })).toString("base64url") + ".verified-by-stub";
  const connector = session(first, { client_id: connectorId, iss: issuer, aud: resource });
  const wrongAudience = session(first, { client_id: connectorId, iss: issuer, aud: "https://other.example/mcp" });
  const valid = new Map([[session(first), first], [session(second), second], [connector, first], [wrongAudience, first]]);
  const auth = () => ({
    async getUser(token: string) {
      const user = valid.has(token) ? { id: valid.get(token) } : null;
      return { data: { user }, error: null };
    }
  });
  const server = appFor(vault, auth as never, {
    webOrigin: "http://localhost:3000", mcpOrigins: [], proxyHops: 0, ready: async () => {},
    webhookDestinations: new Set(["https://hooks.example/osmium"]),
    oauth: {
      issuer, resource, metadata: "https://vault.example/.well-known/oauth-protected-resource/mcp",
      async authorization(token, authorizationId, decision) {
        assert.equal(token, session(first));
        assert.equal(authorizationId, authId);
        if (decision) return { redirect_url: "https://connector.example/callback?code=test-code" };
        return { client: { id: connectorId, name: "OAuth client" }, user: { id: first } };
      }
    },
    async capture() {
      return { suggestions: [
        { title: "Session decision", content: "JWT is required", tags: ["auth"] },
        { title: "Credential", content: "password: example-secret", tags: [] }
      ] };
    }
  }).listen(0, "127.0.0.1");
  t.after(() => new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve())));
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const base = "http://127.0.0.1:" + address.port;
  const send = (path: string, method = "GET", body?: unknown, owner = first) => fetch(base + "/v1" + path, {
    method, headers: { Authorization: "Bearer " + session(owner), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const json = async (response: Response, status = 200) => {
    const result = await response.json();
    assert.equal(response.status, status, JSON.stringify(result));
    return result;
  };

  const project = await json(await send("/collections", "POST", { name: "OsmiumVault" }), 201);
  const privateCollection = await json(await send("/collections", "POST", { name: "Private" }), 201);
  const key = await json(await send("/tool-keys", "POST", {
    name: "Claude Code", grants: [{ collectionId: project.id, access: "write" }]
  }), 201);
  const mcp = new Client({ name: "integration-test", version: "1.0.0" });
  await mcp.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
    requestInit: { headers: { Authorization: "Bearer " + key.token } }
  }));
  try {
    assert.equal((await mcp.listTools()).tools.length, 12);
    const call = (name: string, args: Record<string, unknown>) => mcp.callTool({ name, arguments: args });
    const saved = await call("save_memory", {
      collection: "OsmiumVault", title: "Authentication decision", content: "Use JWT for sessions", tags: ["auth"]
    });
    assert.equal(saved.isError, undefined, JSON.stringify(saved));
    const [memory] = await json(await send("/memories?query=JWT"));
    assert.equal(memory.title, "Authentication decision");
    assert.equal((await call("get_project_context", { project: "osmiumvault" })).isError, undefined);
    const keywordOnlyVault = new Vault(pool as never);
    assert.equal((await keywordOnlyVault.list({ ownerId: first }, { query: "JWT", limit: 10, offset: 0 }))[0].id, memory.id);
    assert.deepEqual(await keywordOnlyVault.list({ ownerId: first }, { query: "unmatched", limit: 10, offset: 0 }), []);
    const semantic = await json(await send("/memories?query=unmatched"));
    assert.equal(semantic[0].id, memory.id);
    assert.equal((await send("/memories/" + memory.id, "GET", undefined, second)).status, 404);
    assert.equal((await call("save_memory", {
      collection: privateCollection.id, title: "Private", content: "Cannot save here"
    })).isError, true);
    assert.equal((await call("edit_memory", {
      id: memory.id, patch: { content: "password: example-secret" }
    })).isError, true);
    const edited = await json(await send("/memories/" + memory.id, "PATCH", { title: "Session decision" }));
    assert.deepEqual(edited.tags, ["auth"]);
    assert.equal((await send("/collections/" + project.id, "DELETE")).status, 409);
    assert.equal((await send("/tool-keys/" + key.id + "/grants", "PUT", [
      { collectionId: project.id, access: "read" }
    ])).status, 204);
    assert.equal((await call("delete_memory", { id: memory.id })).isError, true);
    assert.equal((await call("get_memory", { id: memory.id })).isError, undefined);
    const audit = await json(await send("/audit"));
    assert.ok(audit.some((event: { action: string; toolName: string; memoryIds: string[] }) =>
      event.action === "save_memory" && event.toolName === "Claude Code" && event.memoryIds.includes(memory.id)));
    assert.ok(audit.some((event: { action: string; memoryIds: string[] }) =>
      event.action === "edit_memory_failed" && event.memoryIds.length === 0));
    assert.equal((await json(await send("/export/json"))).memories[0].id, memory.id);
    assert.match(await (await send("/export/md")).text(), /### Session decision/);
    const history = await json(await send("/export/json"));
    const restore = await json(await send("/import/json", "POST", history, second), 201);
    assert.equal(restore.imported, 1);
    assert.equal((await json(await send("/import/json", "POST", history, second), 201)).skipped, 1);
    const unsafe = structuredClone(history);
    unsafe.memories[0].content = "password: example-secret";
    assert.equal((await send("/import/json", "POST", unsafe, second)).status, 422);
    const imported = (await json(await send("/memories", "GET", undefined, second)))[0];
    assert.notEqual(imported.id, memory.id);
    assert.equal(imported.content, memory.content);
    const restoredHistory = await json(await send("/memories/" + imported.id + "/versions", "GET", undefined, second));
    const sourceHistory = history.history.filter((entry: { memoryId: string }) => entry.memoryId === memory.id);
    assert.ok(sourceHistory.length > 0);
    assert.equal(restoredHistory.versions.length, sourceHistory.length);
    assert.equal(restoredHistory.versions[0].snapshot.collectionId, imported.collectionId);
    assert.equal(restoredHistory.revision, history.memories[0].revision);
    const unsafeHistory = structuredClone(history);
    unsafeHistory.history[0].snapshot.content = "password: example-secret";
    assert.equal((await send("/import/json", "POST", unsafeHistory, second)).status, 422);
    const add = (title: string, content: string) => send("/memories", "POST",
      { title, content, tags: ["auth"], collectionId: imported.collectionId }, second);
    await json(await add("Session copy", imported.content), 201);
    await json(await add("Session decision", "Use API keys instead"), 201);
    await db.query("UPDATE osmiumvault.memories SET updated_at=now()-interval '180 days' WHERE id=$1", [imported.id]);
    const review = await json(await send("/hygiene", "GET", undefined, second));
    assert.equal(review.duplicates.length, 1);
    assert.equal(review.possibleConflicts.length, 1);
    assert.equal(review.stale[0].memoryId, imported.id);
    const narrow = await json(await send("/hygiene?limit=1","GET",undefined,second));
    assert.equal(narrow.scanned,3);
    assert.equal(narrow.stale[0].memoryId,imported.id);
    assert.ok(Array.isArray(narrow.nearDuplicates));
    const graph = await json(await send("/graph", "GET", undefined, second));
    assert.equal(graph.nodes.length, 3);
    assert.equal(graph.links.length, 0);
    const [source,target] = graph.nodes.map((node: { id: string }) => node.id);
    const link = { source,target };
    assert.equal((await send("/graph/links","PUT",{ source,target:memory.id },second)).status,404);
    assert.equal((await send("/graph/links","PUT",{ source,target:source },second)).status,400);
    assert.equal((await send("/graph/links","PUT",link,second)).status,204);
    assert.equal((await send("/graph/links","PUT",{ source:target,target:source },second)).status,204);
    assert.equal((await json(await send("/graph","GET",undefined,second))).links.length,1);
    assert.equal((await send("/graph/links","DELETE",link,second)).status,204);
    assert.equal((await json(await send("/graph","GET",undefined,second))).links.length,0);
    assert.ok(graph.nodes.every((node: object) => !("content" in node)));
    const preview = await json(await send("/capture/preview", "POST", { chat: "JWT is required" }));
    assert.equal(preview.suggestions.length, 1);
    assert.equal((await send("/capture/preview", "POST", { chat: "password: example-secret" })).status, 422);

    const discovery = await json(await fetch(base + "/.well-known/oauth-protected-resource/mcp"));
    assert.equal(discovery.resource, resource);
    const mcpPost = (token: string) => fetch(base + "/mcp", {
      method: "POST", headers: { Authorization: "Bearer " + token }
    });
    assert.equal((await mcpPost(connector)).status, 403);
    const challenge = await mcpPost(wrongAudience);
    assert.equal(challenge.status, 401);
    assert.match(challenge.headers.get("www-authenticate") ?? "", /resource_metadata/);
    assert.equal(await hook(), "authenticated");
    const consent = await json(await send("/oauth/authorizations/" + authId, "POST", {
      decision: "approve", grants: [{ collectionId: project.id, access: "read" }]
    }));
    assert.match(consent.redirect_url, /code=test-code/);
    assert.equal(await hook(), resource);
    const dashboardDenied = await fetch(base + "/v1/memories", { headers: { Authorization: "Bearer " + connector } });
    assert.equal(dashboardDenied.status, 403);
    const oauthMcp = new Client({ name: "oauth-test", version: "1.0.0" });
    await oauthMcp.connect(new StreamableHTTPClientTransport(new URL(base + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + connector } }
    }));
    try {
      assert.equal((await oauthMcp.callTool({ name: "get_memory", arguments: { id: memory.id } })).isError, undefined);
      assert.equal((await oauthMcp.callTool({ name: "delete_memory", arguments: { id: memory.id } })).isError, true);
    } finally {
      await oauthMcp.close();
    }
    const readOnlyCollections = await call("list_collections",{});
    assert.deepEqual(JSON.parse(readOnlyCollections.content[0].text).map((entry: { id: string }) => entry.id),[project.id]);
    const firstClass = await json(await send("/projects","POST",{ name:"Product" }),201);
    const firstDraft = await json(await send("/memories","POST",{
      content:"We use PostgreSQL for storage",tags:["database"],collectionId:project.id,projectId:firstClass.id,
      type:"decision",importance:4,pinned:true
    }),201);
    assert.match(firstDraft.title,/PostgreSQL/);
    assert.match(firstDraft.summary,/PostgreSQL/);
    const secondDraft = await json(await send("/memories","POST",{
      title:"Storage decision",content:"We use SQLite for storage",tags:["database"],collectionId:project.id,
      projectId:firstClass.id,type:"decision"
    }),201);
    const matches = await json(await send("/memories?projectId=" + firstClass.id + "&tag=Database&type=decision"));
    assert.equal(matches.length,2);
    assert.equal(matches[0].id,firstDraft.id);
    const pending = await json(await send("/conflicts"));
    assert.ok(pending.some((item: { firstId: string; secondId: string }) => [item.firstId,item.secondId].includes(secondDraft.id)));
    const related = await json(await send("/memories/" + firstDraft.id + "/related"));
    assert.equal(related[0].id,secondDraft.id);
    const pack = await json(await send("/context","POST",{ query:"storage",projectId:firstClass.id,tokenBudget:256 }));
    assert.ok(pack.entries.length > 0 && pack.estimatedTokens <= 256);
    await json(await send("/memories/" + firstDraft.id + "/merge","POST",{ sourceId:secondDraft.id }));
    assert.equal((await json(await send("/memories?projectId=" + firstClass.id))).length,1);
    const historyVersions = await json(await send("/memories/" + firstDraft.id + "/versions"));
    assert.equal(historyVersions.versions[0].revision,1);
    const undone = await json(await send("/memories/" + firstDraft.id + "/undo","POST",{ revision:1 }));
    assert.equal(undone.content,"We use PostgreSQL for storage");
    await json(await send("/memories/" + secondDraft.id + "/restore","POST"));
    const expiry = new Date(Date.now()-1000).toISOString();
    await json(await send("/memories/" + secondDraft.id,"PATCH",{ expiresAt:expiry }));
    assert.equal((await json(await send("/memories?projectId=" + firstClass.id + "&state=archived")))[0].id,secondDraft.id);

    const subscription = await json(await send("/webhooks","POST",{ destination:"https://hooks.example/osmium" }),201);
    assert.equal((await json(await send("/webhooks")))[0].secret,undefined);
    const deliveryEvents: string[] = [];
    let failOnce = true;
    const worker = new Worker(pool as never, { embed,webhookDestinations:new Set(["https://hooks.example/osmium"]),
      sendWebhook: async (destination,init) => {
        assert.equal(destination,"https://hooks.example/osmium");
        assert.equal(init?.redirect,"error");
        const headers = new Headers(init?.headers);
        const body = init?.body as string;
        const expected = createHmac("sha256",subscription.secret).update(headers.get("Osmium-Timestamp") + "." + body).digest("hex");
        assert.equal(headers.get("Osmium-Signature"),"sha256=" + expected);
        deliveryEvents.push(headers.get("Osmium-Event-Id") ?? "");
        if (failOnce) { failOnce=false; return new Response(null,{ status:503 }); }
        return new Response(null,{ status:204 });
      },
      capture: async () => ({ suggestions:[{ title:"Tool choice",content:"We decided to use TypeScript",tags:["language"] }] }) });
    const job = await json(await send("/capture/queue","POST",{ collectionId:project.id,chat:"We decided to use TypeScript",
      requestId:"worker-test" }),202);
    assert.equal((await json(await send("/capture/queue","POST",{ collectionId:project.id,chat:"We decided to use TypeScript",
      requestId:"worker-test" }),202)).id,job.id);
    const fixtures = {
      chatgpt:[{current_node:"next",mapping:{next:{message:{author:{role:"user"},content:{parts:["A ChatGPT decision"]}}}}}],
      claude:[{chat_messages:[{sender:"human",content:[{type:"text",text:"A Claude decision"}]}]}],
      gemini:[{title:"Prompted A Gemini decision",response:"Gemini response"}]
    };
    for (const [source,exportData] of Object.entries(fixtures)) {
      const result = await json(await send("/import/"+source,"POST",{ collectionId:project.id,requestId:source,exportData }),202);
      assert.equal(result.jobs.length,1);
    }
    const zip = new ZipFile();
    const html = '<div class="outer-cell"><div>Prompted plan &amp; review<br>Use SQLite</div><script>hidden</script><a href="attachments/notes.txt">Notes</a><a href="attachments/image.png">Image</a></div>';
    zip.addBuffer(Buffer.from(html),"Takeout/My Activity/Gemini Apps/MyActivity.html");
    zip.addBuffer(Buffer.from("Document decision: use SQLite"),"Takeout/My Activity/Gemini Apps/attachments/notes.txt");
    zip.addBuffer(Buffer.from([0,1,2]),"Takeout/My Activity/Gemini Apps/attachments/image.png");
    const buffers: Buffer[] = [];
    const zipReady = new Promise<Buffer>((resolve,reject) => {
      zip.outputStream.on("data",chunk => buffers.push(chunk));
      zip.outputStream.on("end",() => resolve(Buffer.concat(buffers)));
      zip.outputStream.on("error",reject);
    });
    zip.end();
    const archive = await zipReady;
    const upload = (body: Uint8Array | string,type: string,requestId: string) =>
      fetch(base + "/v1/import/gemini?collectionId=" + project.id + "&requestId=" + requestId,{
        method:"POST",headers:{ Authorization:"Bearer " + session(first),"Content-Type":type },body
      });
    const uploaded = await json(await upload(archive,"application/zip","gemini-archive"),202);
    assert.equal(uploaded.jobs.length,2);
    assert.match(uploaded.attachmentsIncluded[0],/notes.txt$/);
    assert.match(uploaded.attachmentsSkipped[0],/image.png$/);
    assert.deepEqual((await json(await upload(archive,"application/zip","gemini-archive"),202)).jobs,uploaded.jobs);
    assert.equal((await upload("broken","application/zip","bad-zip")).status,422);
    assert.equal((await json(await upload(html,"text/html","gemini-html"),202)).jobs.length,1);
    const stored = await db.query("SELECT payload FROM osmiumvault.jobs WHERE id=$1",[uploaded.jobs[0].id]);
    assert.match(stored.rows[0].payload.chat,/plan & review/);
    assert.doesNotMatch(stored.rows[0].payload.chat,/hidden/);
    await worker.schedule();
    let iterations = 0;
    while (iterations++<70 && await worker.step()) {}
    assert.ok(iterations<70);
    const inbox = await json(await send("/capture/inbox"));
    assert.equal(inbox.length,7);
    const accepted = await json(await send("/capture/inbox/" + inbox[0].id,"POST",{ decision:"accept" }));
    assert.equal(accepted.type,"decision");
    assert.equal(await worker.step(),true);
    while (await worker.step()) {}
    assert.ok(deliveryEvents.length >= 1);
    await db.query("UPDATE osmiumvault.jobs SET available_at=now() WHERE kind='webhook' AND status='queued'");
    while (await worker.step()) {}
    assert.ok(deliveryEvents.filter(event => event===deliveryEvents[0]).length>=2);
    assert.equal((await send("/webhooks/" + subscription.id,"DELETE")).status,204);
    const reports = await json(await send("/reports"));
    assert.ok(reports.some((entry: { kind:string }) => entry.kind==="hygiene"));
    for (const item of [firstDraft,secondDraft,accepted]) {
      assert.equal((await send("/memories/" + item.id,"DELETE")).status,204);
    }
    assert.equal((await send("/projects/" + firstClass.id,"DELETE")).status,204);
    const rotated = await json(await send("/tool-keys/" + key.id + "/rotate","POST"));
    assert.notEqual(rotated.token,key.token);
    assert.equal((await mcpPost(key.token)).status,401);
    const quick = await fetch(base + "/v1/quick-search", { headers:{ Authorization:"Bearer " + rotated.token } });
    assert.equal(quick.status,200);
    const cli = (args: string[]) => promisify(execFile)(process.execPath,
      [fileURLToPath(new URL("../scripts/osmium.mjs",import.meta.url)),...args],
      { env:{ ...process.env,OSMIUM_URL:base,OSMIUM_TOOL_KEY:rotated.token },timeout:5000 });
    assert.match((await cli(["status"])).stdout,/OsmiumVault is ready/);
    assert.ok(JSON.parse((await cli(["search","JWT"])).stdout).some((result: { id:string }) => result.id===memory.id));
    assert.equal((await send("/tool-keys/" + key.id + "/grants","PUT",[{ collectionId:project.id,access:"write" }])).status,204);
    const cliSave = JSON.parse((await promisify(execFile)(process.execPath,
      [fileURLToPath(new URL("../scripts/osmium.mjs",import.meta.url)),"save","CLI decision"],
      { env:{ ...process.env,OSMIUM_URL:base,OSMIUM_TOOL_KEY:rotated.token,OSMIUM_COLLECTION_ID:project.id },timeout:5000 })).stdout);
    assert.equal(cliSave.capturedBy,key.id);
    assert.equal((await json(await send("/memories?toolId=" + key.id))).length,2);
    assert.equal((await send("/memories/" + cliSave.id,"DELETE")).status,204);
    const quota = new Vault(pool as never,undefined,{ requestsPerDay:1 });
    const isolated = { ownerId:"55555555-5555-4555-8555-555555555555" };
    await quota.accountRequest(isolated);
    await assert.rejects(() => quota.accountRequest(isolated),/Daily vault request limit/);
    for (const profile of ["cursor","claude-code","gemini-cli","antigravity","chatgpt","claude"]) {
      const bundle = JSON.parse((await cli(["config",profile])).stdout);
      const config = bundle.mcpServers?.osmiumvault;
      assert.equal(config?.httpUrl ?? config?.serverUrl ?? config?.url ?? bundle.endpoint,base + "/mcp");
      assert.ok(!JSON.stringify(bundle).includes(rotated.token));
    }

    const [connection] = (await json(await send("/tool-keys"))).filter((entry: { oauthClientId?: string }) =>
      entry.oauthClientId === connectorId);
    assert.equal((await send("/tool-keys/" + connection.id, "DELETE")).status, 204);
    assert.equal(await hook(), "authenticated");
    assert.equal((await mcpPost(connector)).status, 403);
    assert.equal((await send("/tool-keys/" + key.id, "DELETE")).status, 204);
    assert.equal((await fetch(base + "/mcp", { method: "POST", headers: { Authorization: "Bearer " + key.token } })).status, 401);
    const rejected = await fetch(base + "/mcp", { method: "POST", headers: { Origin: "https://elsewhere.example" } });
    assert.equal(rejected.status, 403);
    assert.equal((await send("/memories/" + memory.id, "DELETE")).status, 204);
    assert.equal((await send("/collections/" + project.id, "DELETE")).status, 204);
    assert.equal((await send("/privacy/delete-all","POST",{ confirmation:"wrong" },second)).status,400);
    assert.ok((await json(await send("/privacy/delete-all","POST",{ confirmation:"DELETE ALL MEMORIES" },second))).deleted > 0);
    assert.deepEqual(await json(await send("/memories?state=all","GET",undefined,second)),[]);
  } finally {
    await mcp.close();
  }
});




