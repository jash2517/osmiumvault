import {readFile} from "node:fs/promises";
import {resolve} from "node:path";
import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import pg from "pg";

const { LIVE_BASE_URL, LIVE_TEST_EMAIL, LIVE_TEST_PASSWORD, LIVE_VERIFY_EMBEDDING, DATABASE_URL } = process.env;
if (!LIVE_BASE_URL || !LIVE_TEST_EMAIL || !LIVE_TEST_PASSWORD) {
  console.error("Configure LIVE_BASE_URL, LIVE_TEST_EMAIL, and LIVE_TEST_PASSWORD for a sandbox account.");
  process.exit(2);
}
if (LIVE_VERIFY_EMBEDDING === "1" && !DATABASE_URL) {
  console.error("DATABASE_URL must point to the test backend database when checking persisted embeddings.");
  process.exit(2);
}
if (!URL.canParse(LIVE_BASE_URL)) throw new Error("Set LIVE_BASE_URL to the backend origin on its own line");
const base = new URL(LIVE_BASE_URL);
if (base.username || base.password || base.search || base.hash || base.pathname !== "/") {
  throw new Error("Use the backend origin without credentials, query, or path");
}
assert.ok(base.protocol === "https:" || (base.protocol === "http:" && ["localhost", "127.0.0.1"].includes(base.hostname)));
const request = async (path, method = "GET", token, body) => {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = "Bearer " + token;
  const response = await fetch(new URL(path, base),
    { redirect: "error", method, headers, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error(method + " " + path + " returned HTTP " + response.status);
  return response.status === 204 ? undefined : response.json();
};

await request("/ready");
const login = await request("/v1/auth/login", "POST", undefined,
  { email: LIVE_TEST_EMAIL, password: LIVE_TEST_PASSWORD });
const session = login.session?.access_token;
assert.ok(session, "Hosted login must issue an access token");
const api = (path, method, body) => request("/v1/" + path, method, session, body);
const suffix = randomUUID();
const semanticQuery = "An automobile is parked next to the home.";
const lexicalQuery = "Motorway orchard";
const client = new Client({ name: "osmiumvault-live-verification", version: "0.1.0" });
const profile = process.env.LIVE_PLUGIN_PROFILE;
const readers = [];
async function installedServer(file) {
  const config = JSON.parse(await readFile(resolve(profile,file),"utf8")).mcpServers.osmiumvault;
  assert.equal(config.url, new URL("/mcp",base).href);
  return config;
}
let project, key, savedId;
try {
  const settings = await api("capture/jobs");
  if (settings.extractionEnabled && LIVE_VERIFY_EMBEDDING !== "1") {
    throw new Error("Use an AI-off sandbox or explicitly opt in to paid embedding verification");
  }
  project = await api("collections", "POST", { name: "Smoke " + suffix });
  key = await api("tool-keys", "POST", { name: "Smoke verification", grants: [{ collectionId: project.id, access: "write" }] });
  if (profile) {
    const writer = await installedServer("claude/plugins/cache/osmiumvault-tools/osmiumvault/1.0.0/.mcp.json");
    assert.equal(writer.headers.Authorization,"Bearer ${user_config.vault_key}");
    for (const name of ["codex","antigravity"]) {
      const config = await installedServer(name==="codex"
        ? "codex/plugins/cache/osmiumvault-tools/osmiumvault/1.0.0/.mcp.json"
        : ".gemini/config/plugins/osmiumvault/mcp_config.json");
      if (name==="codex") assert.equal(config.bearer_token_env_var,"OSMIUM_CODEX_KEY");
      else assert.equal(config.headers.Authorization,"Bearer ${OSMIUM_ANTIGRAVITY_KEY}");
      const grant = await api("tool-keys","POST",{name:"Smoke "+name,grants:[{collectionId:project.id,access:"read"}]});
      const reader = new Client({name:"smoke-"+name,version:"1.0.0"});
      readers.push({reader,grant});
      await reader.connect(new StreamableHTTPClientTransport(new URL(config.url),{
        requestInit:{headers:{Authorization:"Bearer "+grant.token},redirect:"error"}
      }));
    }
  }
  await client.connect(new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { Authorization: "Bearer " + key.token }, redirect: "error" }
  }));
  const title = lexicalQuery + " " + suffix.slice(0,8);
  const result = await client.callTool({ name: "save_memory", arguments: {
    collection: project.id, title, content: "The car is parked beside the house.", tags: ["verification"]
  } });
  assert.ok(!result.isError && result.content[0]?.type === "text", "MCP must return a saved memory");
  savedId = JSON.parse(result.content[0].text).id;
  const saved = await api("memories/" + savedId);
  assert.equal(saved.collectionId, project.id);
  const recalled = await client.callTool({ name: "search_memories", arguments: { query: lexicalQuery } });
  assert.ok(!recalled.isError && recalled.content.some(part => part.type === "text" && part.text.includes(savedId)),
    "MCP keyword recall must find the saved memory");
  for (const {reader} of readers) {
    const list = await reader.callTool({name:"list_collections",arguments:{}});
    assert.deepEqual(JSON.parse(list.content[0].text).map(item=>item.id),[project.id]);
    const result = await reader.callTool({name:"search_memories",arguments:{query:lexicalQuery}});
    assert.ok(JSON.parse(result.content[0].text).some(item=>item.id===savedId && item.content===saved.content));
    const denied = await reader.callTool({name:"update_memory",arguments:{id:savedId,patch:{title:"Denied smoke update"}}});
    assert.equal(denied.isError,true);
  }
  if (profile) console.log("Installed configs checked. SDK handoff to two independent read-only clients passed.");
  if (process.env.LIVE_LOCAL_BROWSER === "1") {
    assert.equal(base.origin, "http://127.0.0.1:3001");
    const { chromium } = await import("../frontend/node_modules/playwright/index.mjs");
    const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    try {
      const page = await browser.newPage({ serviceWorkers: "block" });
      const origin = "http://localhost:3000";
      await page.route("**/*", route => {
        const target = new URL(route.request().url());
        return [origin,base.origin].includes(target.origin) ? route.continue() : route.abort();
      });
      await page.goto(origin + "/vault");
      await page.waitForURL(origin + "/login");
      await page.getByLabel("Email").fill(LIVE_TEST_EMAIL);
      await page.getByLabel("Password").fill(LIVE_TEST_PASSWORD).catch(() => { throw new Error("Password input unavailable"); });
      const click = name => page.getByRole("button", { name, exact: true }).click();
      await click("Sign in");
      await page.waitForURL(origin + "/vault");
      const card = page.locator(".vault-memory").filter({hasText:title});
      await card.locator("summary").click();
      await card.getByText(saved.content, {exact:true}).waitFor();
      await click("Graph");
      await page.locator(".vault-orbit h3").filter({hasText:title}).waitFor();
      await click("Timeline");
      await card.waitFor();
      await click("Sign out");
      await page.waitForURL(origin + "/login");
      console.log("Live browser login, MCP memory in feed, graph, timeline and logout passed.");
    } finally {
      await browser.close();
    }
  }
  const audit = await api("audit");
  assert.ok(audit.some(event => event.keyId === key.id && event.memoryIds.includes(savedId)));
  if (LIVE_VERIFY_EMBEDDING === "1") {
    const pool = new pg.Pool({ connectionString: DATABASE_URL, connectionTimeoutMillis: 5000 });
    try {
      let present = false;
      const deadline = Date.now()+45000;
      while (!present && Date.now()<deadline) {
        const { rows } = await pool.query(`SELECT embedding IS NOT NULL AS present,
          search_document @@ websearch_to_tsquery('english',$2) AS semantic_query_has_lexical_match
          FROM osmiumvault.memories WHERE id=$1`,[savedId,semanticQuery]);
        present = rows[0]?.present === true;
        assert.equal(rows[0]?.semantic_query_has_lexical_match, false, "Paraphrase must not match the keyword branch");
        if (!present) await delay(1000);
      }
      assert.ok(present,"Expected the background worker to persist an embedding within 45 seconds");
      const search = query => api("memories?" + new URLSearchParams({ query, collectionId: project.id }));
      assert.ok((await search(lexicalQuery)).some(memory => memory.id === savedId), "Hybrid search must find the keyword query");
      assert.ok((await search(semanticQuery)).some(memory => memory.id === savedId), "Hybrid search must find the paraphrase using the persisted embedding");
    } finally {
      await pool.end();
    }
  }
  console.log("Live email login, MCP save and recall, REST retrieval and audit passed" +
    (LIVE_VERIFY_EMBEDDING === "1" ? ", including embedding persistence and keyword and semantic retrieval." : "."));
} finally {
  const cleanup = [() => client.close()];
  for (const {reader,grant} of readers) cleanup.push(()=>reader.close(),()=>api("tool-keys/"+grant.id,"DELETE"));
  if (key) cleanup.push(() => api("tool-keys/" + key.id, "DELETE"));
  if (savedId) cleanup.push(() => api("memories/" + savedId, "DELETE"));
  if (project) cleanup.push(() => api("collections/" + project.id, "DELETE"));
  cleanup.push(() => api("auth/logout", "POST"));
  for (const operation of cleanup) {
    try { await operation(); } catch { console.error("A smoke-test cleanup step failed."); process.exitCode = 1; }
  }
}
