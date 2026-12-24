import { AccountAI } from "../src/byok.ts";
import assert from "node:assert/strict";
import { once } from "node:events";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, readdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { resolve } from "node:path";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "../frontend/node_modules/playwright/index.mjs";
import { mountExport } from "../frontend/export-test.mjs";
import { appFor } from "../src/app.ts";
import { Vault } from "../src/vault.ts";
import { Worker } from "../src/worker.ts";

const database = new PGlite({ extensions: { vector } });
const browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
let server;
try {
  const migrations = new URL("../migrations/", import.meta.url);
  for (const name of (await readdir(migrations)).filter(name => name.endsWith(".sql")).sort()) {
    await database.exec(await readFile(new URL(name, migrations), "utf8"));
  }
  const pool = {
    query: database.query.bind(database),
    async connect() { return { query: pool.query, release() {} }; },
  };
  const accounts = new Map();
  const access = new Map();
  const refresh = new Map();
  function issue(user) {
    const access_token = "fixture." + Buffer.from(JSON.stringify({
      sub: user.id, jti: randomUUID(),
    })).toString("base64url") + ".fixture";
    const refresh_token = randomUUID();
    access.set(access_token, user);
    refresh.set(refresh_token, user);
    return { access_token, refresh_token };
  }
  const auth = () => ({
    async signUp({ email, password }) {
      const user = { id: randomUUID(), email };
      accounts.set(email, { user, password });
      return { data: { session: email.startsWith("confirm") ? null : issue(user) } };
    },
    async signInWithPassword({ email, password }) {
      const account = accounts.get(email);
      return account?.password === password
        ? { data: { session: issue(account.user) } } : { error: true };
    },
    async signInWithIdToken({ provider, token, nonce }) {
      const digest = createHash("sha256").update(nonce).digest("hex");
      assert.equal(provider, "google");
      assert.equal(token, "fixture:" + digest);
      return { data: { session: issue({ id: randomUUID(), email: "google@example.test" }) } };
    },
    async getUser(token) { return { data: { user: access.get(token) } }; },
    async refreshSession({ refresh_token }) {
      const user = refresh.get(refresh_token);
      if (!user) return { error: true };
      refresh.delete(refresh_token);
      return { data: { session: issue(user) } };
    },
    admin: { async signOut(token) {
      const user = access.get(token);
      access.delete(token);
      for (const [key, owner] of refresh) if (owner === user) refresh.delete(key);
      return { error: null };
    } },
  });
  const authorizationId = randomUUID();
  const denyId = randomUUID();
  const connectorId = randomUUID();
  const decisions = [];
  let mcpPosts = 0;
  const extractTestConversation = async () => ({ suggestions: [
    { title: "Lab checklist", content: "We decided to record each calibration in the lab book.", tags: ["calibration"] },
    { title: "Unneeded draft", content: "An unused suggestion for the review test.", tags: [] },
  ] });
  const ai = new AccountAI(pool, "ab".repeat(32), "fixture", async url => {
    if (url.endsWith("/embeddings")) return Response.json({ data: [{ embedding: Array(1536).fill(1) }] });
    return Response.json({ status: "completed", output: [{ content: [
      { type: "output_text", text: JSON.stringify(await extractTestConversation()) }
    ] }] });
  });
  const worker = new Worker(pool, { ai, webhookDestinations: new Set() });
  const app = appFor(new Vault(pool, undefined, { ai, asyncEmbedding: true }), auth, {
    savePreferences: async (token, preferences) => {
      access.get(token).user_metadata = { osmiumvault: preferences };
    },
    webOrigin: "https://demo.test", mcpOrigins: [], proxyHops: 0, ready: async () => {},
    ai,
    oauth: {
      issuer: "https://issuer.test/auth/v1",
      resource: "https://vault.test/mcp",
      metadata: "https://vault.test/.well-known/oauth-protected-resource/mcp",
      async authorization(token, id, decision) {
        assert.ok([authorizationId, denyId].includes(id));
        if (decision) {
          decisions.push(decision);
          return { redirect_url: "https://connector.test/" + decision };
        }
        return {
          authorization_id: id,
          client: { id: connectorId, name: "Test remote connector" },
          user: { id: access.get(token).id },
          redirect_uri: "https://connector.test/callback",
          scope: "openid email",
        };
      },
    },
  });
  const { createServer } = await import("node:http");
  server = createServer((req, res) => {
    if (req.method === "POST" && req.url === "/mcp") {
      res.on("finish", () => { if (res.statusCode === 200) mcpPosts++; });
    }
    app(req, res);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  const api = "http://127.0.0.1:" + server.address().port;
  const page = await browser.newPage({ viewport: { width: 390, height: 800 } });
  process.chdir(fileURLToPath(new URL("../frontend/", import.meta.url)));
  await mountExport(page);
  await page.route("https://connector.test/**", route => route.fulfill({
    contentType: "text/html", body: "<p>Back at the connector.</p>",
  }));
  const apiOrigin = process.env.TEST_FRONTEND_API_ORIGIN || "http://127.0.0.1:3001";
  await page.route(apiOrigin + "/v1/**", async route => {
    const request = route.request();
    const response = await fetch(api + new URL(request.url()).pathname + new URL(request.url()).search, {
      method: request.method(), headers: await request.allHeaders(), body: request.postDataBuffer() ?? undefined,
    });
    if (new URL(request.url()).pathname === "/v1/capture/queue" && response.status === 202) {
      const job = await response.clone().json();
      for (let step = 0; step < 30; step++) {
        const { rows } = await database.query("SELECT status FROM osmiumvault.jobs WHERE id=$1", [job.id]);
        if (rows[0].status === "done") break;
        assert.ok(await worker.step(), "The worker should process the queued conversation");
      }
    }
    const headers = Object.fromEntries(response.headers);
    delete headers["content-encoding"];
    delete headers["transfer-encoding"];
    await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) });
  });
  await page.route("https://accounts.google.com/gsi/client", route => route.fulfill({
    contentType: "text/javascript",
    body: `window.google = {accounts:{id:{
      initialize(settings) { this.settings = settings; },
      renderButton(node) {
        const button = document.createElement("button");
        button.textContent = "Continue with Google";
        button.onclick = () => this.settings.callback({credential:"fixture:" + this.settings.nonce});
        node.append(button);
      }
    }}};`,
  }));
  const email = "student@example.test";
  const password = "local-test-password";
  await page.goto("https://demo.test/vault");
  await page.waitForURL("**/login");
  await page.getByRole("link", { name: "Create an account" }).click();
  await page.getByLabel("Email").fill("confirm@example.test");
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.getByText("Check your email", { exact: false }).waitFor();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Create account" }).click();
  await page.waitForURL("**/vault");
  await page.getByText("No memories yet.", { exact: false }).waitFor();
  if (process.env.WORKSPACE_ONLY === "1") {
    const { verifyWorkspace } = await import("./workspace-flow.mjs");
    try { await verifyWorkspace(page, database, accounts.get(email).user.id, worker); }
    catch(error) {
      console.log((await page.locator("main").innerText()).slice(-520));
      throw error;
    }
  } else {
  await page.getByRole("button", { name: "New memory", exact: true }).click();
  await page.getByLabel("Title").fill("Phase 3 round trip");
  await page.getByLabel("Memory text").fill("The telescope coordinates are in the notebook.");
  await page.getByLabel("Tags").fill("astronomy, projects");
  await page.getByLabel("Collection name").fill("Observations");
  await page.getByRole("button", { name: "Save memory" }).click();
  const card = page.locator(".vault-memory").filter({ hasText: "Phase 3 round trip" });
  await card.locator("summary").click();
  await card.getByText("The telescope coordinates are in the notebook.", { exact: true }).waitFor();
  const search = page.getByLabel("Search memories", { exact: true });
  await search.fill("telescope");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("heading", { name: "Search results" }).waitFor();
  await card.locator("summary").click();
  await card.getByRole("button", { name: "Edit memory" }).click();
  await page.getByLabel("Title").fill("Phase 3 revised record");
  await page.getByLabel("Memory text").fill("The microscope calibration is complete.");
  await page.getByRole("button", { name: "Save memory" }).click();
  const revised = page.locator(".vault-memory").filter({ hasText: "Phase 3 revised record" });
  await revised.waitFor();
  const sectionButton = name => page.getByRole("button", { name, exact: true });
  await revised.locator("summary").click();
  await sectionButton("Version history").click();
  await sectionButton("Restore version 1").waitFor();
  await sectionButton("Pin").click();
  await revised.getByText("★ Pinned", {exact:true}).waitFor();
  await revised.locator("summary").click();
  await sectionButton("Archive").click();
  await revised.waitFor({ state: "detached" });
  await page.locator(".vault-filters summary").click();
  await page.getByLabel("Visibility").selectOption("archived");
  await sectionButton("Search").click();
  await revised.locator("summary").click();
  await sectionButton("Restore memory").click();
  await revised.waitFor({state:"detached"});
  await sectionButton("Clear search").click();
  await revised.waitFor();
  await sectionButton("Graph").click();
  await page.locator(".network-node").filter({hasText:"Phase 3 revised record"}).click();
  await page.locator(".network-editor h3").filter({hasText:"Phase 3 revised record"}).waitFor();
  await sectionButton("Timeline").click();
  await revised.waitFor();
  await sectionButton("Export").click();
  for (const format of ["JSON", "Markdown"]) {
    const pending = page.waitForEvent("download");
    await sectionButton("Download " + format).click();
    const file = await pending;
    assert.match(await readFile(await file.path(), "utf8"), /Phase 3 revised record/);
  }
  console.log("Workspace history, pin, archive, filter, restore, graph, timeline and downloads passed.");
  await page.reload();
  await search.fill("microscope");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await page.getByRole("heading", { name: "Search results" }).waitFor();
  await revised.locator("summary").click();
  await revised.getByText("The microscope calibration is complete.", { exact: true }).waitFor();
  await revised.getByRole("button", { name: "Delete memory" }).click();
  await page.getByRole("button", { name: "Cancel", exact: true }).click();
  await revised.getByText("The microscope calibration is complete.", { exact: true }).waitFor();
  await revised.getByRole("button", { name: "Delete memory" }).click();
  await page.getByRole("button", { name: "Delete permanently" }).click();
  await page.getByText("No memories match your search.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Clear search" }).click();
  await page.getByText("No memories yet.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Review inbox", exact: true }).click();
  await page.getByLabel("OpenAI API key").fill("sk-" + "a".repeat(32));
  assert.ok(await page.getByLabel("Conversation", { exact: true }).isDisabled());
  await page.getByRole("button", { name: "Enable OpenAI" }).click();
  await page.getByRole("button", { name: "Remove key" }).waitFor();
  await page.getByLabel("Conversation", { exact: true }).fill("We decided to record each calibration in the lab book.");
  await page.getByLabel("Destination collection", { exact: true }).selectOption({ label: "Observations" });
  await page.getByRole("button", { name: "Extract suggestions" }).click();
  const suggestion = title => page.locator(".capture-draft").filter({
    has: page.getByRole("heading", { name: title, exact: true }),
  });
  await suggestion("Lab checklist").waitFor();
  const beforeReview = await database.query("SELECT id FROM osmiumvault.memories WHERE title='Lab checklist'");
  assert.equal(beforeReview.rows.length, 0);
  await suggestion("Unneeded draft").getByRole("button", { name: "Dismiss suggestion" }).click();
  await suggestion("Unneeded draft").waitFor({ state: "detached" });
  await suggestion("Lab checklist").getByRole("button", { name: "Approve memory" }).click();
  await page.getByText("Memory approved and saved.", { exact: true }).waitFor();
  await page.getByText("No pending suggestions.", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Remove key" }).click();
  await page.getByRole("button", { name: "Enable OpenAI" }).waitFor();
  await page.getByRole("button", { name: "Memories", exact: true }).click();
  await page.locator(".vault-memory").filter({ hasText: "Lab checklist" }).waitFor();
  assert.equal(await page.locator(".vault-memory").filter({ hasText: "Unneeded draft" }).count(), 0);
  console.log("Conversation extraction, worker processing, review, dismissal, and approved memory persistence passed.");

  if (process.env.WORKSPACE_ONLY !== "core") {
  async function saveMemory(owner, title, collectionName = "Projects") {
    const { access_token } = issue(owner);
    async function post(path, body) {
      const result = await fetch(api + "/v1" + path, {
        method: "POST", headers: { Authorization: "Bearer " + access_token, "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      assert.equal(result.status, 201);
      return result.json();
    }
    const collection = await post("/collections", { name: collectionName });
    await post("/memories", { title, content: title + " content", collectionId: collection.id });
    return collection;
  }
  const projects = await saveMemory(accounts.get(email).user, "Study assistant plan");
  const privateNotes = await saveMemory(accounts.get(email).user, "Private journal", "Private notes");
  await saveMemory({ id: randomUUID(), email: "another@example.test" }, "Another user's memory");
  access.clear();
  await page.reload();
  await page.getByText("Study assistant plan", { exact: true }).click();
  await page.getByText("Study assistant plan content", { exact: true }).waitFor();
  assert.equal(await page.getByText("Another user's memory", { exact: true }).count(), 0);

  await page.getByRole("button", { name: "Connected tools", exact: true }).click();
  await page.setViewportSize({ width: 320, height: 740 });
  const picker = page.getByLabel("AI tool");
  const snippet = page.locator(".mcp-snippet");
  const claudeConfig = JSON.parse(await snippet.textContent());
  assert.equal(claudeConfig.mcpServers.osmiumvault.type, "http");
  assert.equal(claudeConfig.mcpServers.osmiumvault.headers.Authorization, "Bearer ${OSMIUM_TOOL_KEY}");
  for (const [name, field] of [["Cursor", "url"], ["Gemini CLI", "httpUrl"], ["Antigravity", "serverUrl"]]) {
    await picker.selectOption(name);
    assert.ok(JSON.parse(await snippet.textContent()).mcpServers.osmiumvault[field].endsWith("/mcp"));
  }
  await picker.selectOption("Claude Desktop");
  const desktopSetup = JSON.parse(await snippet.textContent()).mcpServers.osmiumvault;
  assert.equal(desktopSetup.env.OSMIUM_MCP_URL, process.env.TEST_MCP_ENDPOINT || apiOrigin + "/mcp");
  await picker.selectOption("Claude Code");
  async function createKey(name, collection, permission) {
    await page.getByRole("button", { name: "Create API key" }).click();
    await page.getByLabel("Tool name").fill(name);
    await page.getByLabel(`Access for ${collection}`, { exact: true }).selectOption(permission);
    await page.getByRole("button", { name: "Generate key" }).click();
    const token = await page.getByLabel("One-time API key").inputValue();
    assert.ok(token.startsWith("ovk_"));
    await page.getByRole("button", { name: "Dismiss key" }).click();
    return token;
  }
  const reader = await createKey("Study tool", "Projects", "read");
  if (process.env.OSMIUM_TEST_CLAUDE_BIN) {
    const preview = resolve("preview");
    await mkdir(preview, { recursive: true });
    const configDir = await mkdtemp(resolve(preview, "claude-mcp-test-"));
    const env = { ...process.env, CLAUDE_CONFIG_DIR: configDir, DISABLE_TELEMETRY: "1" };
    const run = args => promisify(execFile)(process.env.OSMIUM_TEST_CLAUDE_BIN, args, {
      cwd: configDir, env, timeout: 30000,
    });
    await run(["mcp", "add", "--transport", "http", "--scope", "local", "osmiumvault", api + "/mcp", "--header", "Authorization: Bearer " + reader]).catch(() => {
      throw new Error("Claude Code could not register the disposable test MCP server.");
    });
    const result = await run(["mcp", "list"]);
    assert.ok(/osmiumvault:[^\r\n]*Connected/i.test(result.stdout), "Claude Code should report the server connected");
    assert.ok(mcpPosts > 0, "The backend must have served a real MCP request from Claude Code");
    console.log("Claude Code CLI connected to the local OsmiumVault MCP server using a scoped API key.");
  }
  const writer = await createKey("Journal tool", "Private notes", "write");
  const desktop = new Client({ name: "stdio-bridge-test", version: "1.0.0" });
  const remote = new Client({ name: "streamable-http-test", version: "1.0.0" });
  try {
    await desktop.connect(new StdioClientTransport({
      command: process.execPath,
      args: [fileURLToPath(new URL("../scripts/osmium-desktop.mjs", import.meta.url))],
      env: { OSMIUM_MCP_URL: api + "/mcp", OSMIUM_TOOL_KEY: writer },
      stderr: "pipe",
    }));
    const remoteGrant = await createKey("Handoff reader", "Private notes", "read");
    await remote.connect(new StreamableHTTPClientTransport(new URL(api + "/mcp"), {
      requestInit: { headers: { Authorization: `Bearer ${remoteGrant}` } },
    }));
    async function payload(client, name, args) {
      const result = await client.callTool({ name, arguments: args });
      assert.equal(result.isError, undefined, name + " should succeed");
      return JSON.parse(result.content[0].text);
    }
    assert.ok((await desktop.listTools()).tools.some(tool => tool.name === "save_memory"));
    assert.deepEqual((await payload(desktop, "list_collections", {})).map(c => c.id), [privateNotes.id]);
    assert.deepEqual((await payload(remote, "list_collections", {})).map(c => c.id), [privateNotes.id]);
    const created = await payload(desktop, "save_memory", {
      collection: privateNotes.id, title: "Stdio bridge handoff", content: "A calibration sample crossed the bridge.",
    });
    const found = await payload(remote, "search_memory", { query: "calibration" });
    assert.ok(found.some(memory => memory.id === created.id && memory.content === created.content));
    await page.reload();
    const handoffCard = page.locator(".vault-memory").filter({ hasText: "Stdio bridge handoff" });
    await handoffCard.locator("summary").click();
    await handoffCard.getByText(created.content, { exact: true }).waitFor();
    await page.getByRole("button", { name: "Connected tools", exact: true }).click();
    const denied = await desktop.callTool({ name: "save_memory", arguments: {
      collection: projects.id, title: "Denied fixture", content: "This should not be saved.",
    } });
    assert.equal(denied.isError, true);
    assert.equal((await remote.callTool({ name: "save_memory", arguments: {
      collection: privateNotes.id, title: "Denied fixture", content: "This should not be saved.",
    } })).isError, true);
    assert.deepEqual(await payload(remote, "search_memory", { query: "Study assistant plan", collectionId: projects.id }), []);
    await payload(desktop, "delete_memory", { id: created.id });
    console.log("Stdio bridge to Streamable HTTP handoff and collection scopes passed using SDK test clients.");
  } finally {
    await Promise.allSettled([desktop.close(), remote.close()]);
  }
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  async function callTool(token, path, body) {
    return fetch(api + "/v1/" + path, {
      method: body ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  async function assertVisibleTitles(token, titles) {
    const result = await callTool(token, "quick-search");
    assert.equal(result.status, 200);
    assert.deepEqual((await result.json()).map(memory => memory.title).sort(), [...titles].sort());
  }
  await assertVisibleTitles(reader, ["Study assistant plan"]);
  await assertVisibleTitles(writer, ["Private journal"]);
  const capture = collectionId => ({ title: "Tool capture", content: "A scoped tool saved this note.", collectionId });
  assert.equal((await callTool(reader, "quick-capture", capture(projects.id))).status, 404);
  assert.equal((await callTool(writer, "quick-capture", capture(projects.id))).status, 404);
  const capturedResponse = await callTool(writer, "quick-capture", capture(privateNotes.id));
  assert.equal(capturedResponse.status, 201);
  const capturedMemory = await capturedResponse.json();
  assert.equal((await callTool(writer, "memories")).status, 401);

  const studyTool = page.locator(".vault-record").filter({ has: page.getByRole("heading", { name: "Study tool", exact: true }) });
  await studyTool.getByRole("button", { name: "Edit permissions" }).click();
  await page.getByLabel("Access for Projects", { exact: true }).selectOption("none");
  await page.getByLabel("Access for Private notes", { exact: true }).selectOption("read");
  await page.getByRole("button", { name: "Save permissions" }).click();
  await page.getByText("Collection permissions updated.").waitFor();
  await assertVisibleTitles(reader, ["Private journal", "Tool capture"]);
  await studyTool.getByRole("button", { name: "Rotate key" }).click();
  await studyTool.getByRole("button", { name: "Confirm rotation" }).click();
  const rotated = await page.getByLabel("One-time API key").inputValue();
  assert.ok(rotated.startsWith("ovk_") && rotated !== reader);
  await page.getByRole("button", { name: "Dismiss key" }).click();
  assert.equal((await callTool(reader, "quick-search")).status, 401);
  await assertVisibleTitles(rotated, ["Private journal", "Tool capture"]);
  await studyTool.getByRole("button", { name: "Revoke access" }).click();
  await studyTool.getByRole("button", { name: "Confirm revocation" }).click();
  await studyTool.getByText("Revoked", { exact: true }).waitFor();
  assert.equal((await callTool(rotated, "quick-search")).status, 401);
  await page.getByRole("button", { name: "Audit log", exact: true }).click();
  const writeEvent = page.locator(".vault-events li.vault-record").filter({
    has: page.getByRole("heading", { name: "Save memory", exact: true }),
  }).filter({ hasText: "Journal tool" }).filter({ hasText: capturedMemory.id });
  await writeEvent.waitFor();
  await writeEvent.getByText("1 memory", { exact: true }).click();
  await writeEvent.locator("code").waitFor();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth), 0);
  await page.getByRole("button", { name: "Older events" }).click();
  await page.locator(".vault-events .vault-record").first().waitFor();
  await page.getByRole("button", { name: "Refresh activity" }).click();
  await writeEvent.waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");

  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill("wrong-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("alert").getByText("Sign-in failed").waitFor();
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Study assistant plan", { exact: true }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  await page.getByRole("button", { name: "Continue with Google" }).click();
  await page.getByText("google@example.test", { exact: true }).waitFor();
  assert.equal(await page.getByText("Study assistant plan", { exact: true }).count(), 0);
  await page.getByRole("button", { name: "Connected tools", exact: true }).click();
  await page.getByText("No tools connected yet.", { exact: false }).waitFor();
  await page.getByRole("button", { name: "Sign out" }).click();
  await page.waitForURL("**/login");
  await page.goto("https://demo.test/oauth/consent?authorization_id=" + authorizationId);
  await page.waitForURL(url => url.pathname === "/login" && url.searchParams.get("authorization_id") === authorizationId);
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(password);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByRole("heading", { name: "Test remote connector" }).waitFor();
  assert.ok(await page.getByRole("button", { name: "Approve access" }).isDisabled());
  await page.getByLabel("Access for Projects", { exact: true }).selectOption("read");
  await page.getByRole("button", { name: "Approve access" }).click();
  await page.waitForURL("https://connector.test/approve");
  const grant = await database.query("SELECT g.collection_id, g.can_write FROM osmiumvault.grants g JOIN osmiumvault.tool_keys k ON k.id=g.key_id WHERE k.oauth_client_id=$1", [connectorId]);
  assert.deepEqual(grant.rows, [{ collection_id: projects.id, can_write: false }]);
  await page.goto("https://demo.test/oauth/consent?authorization_id=" + denyId);
  await page.getByRole("heading", { name: "Test remote connector" }).waitFor();
  await page.getByRole("button", { name: "Deny", exact: true }).click();
  await page.waitForURL("https://connector.test/deny");
  assert.deepEqual(decisions, ["approve", "deny"]);
  console.log("Connector setup profiles, sign-in return, OAuth approval with a scoped grant, and denial passed.");
  console.log("Account and memory flows, two scoped keys, grant changes, rotation, revocation, audit log, and account isolation passed.");
  }
  }
} finally {
  await browser.close();
  if (server) await new Promise(resolve => server.close(resolve));
  await database.close();
}
