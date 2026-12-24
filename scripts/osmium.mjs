#!/usr/bin/env node
import { readFile } from "node:fs/promises";

const [command, ...args] = process.argv.slice(2);
const usage = "osmium save <text> | osmium save --file <path> | osmium search <query> | osmium status | osmium config <client>";

function config(client, url) {
  const endpoint = new URL("/mcp",url).href;
  const headers = { Authorization:"Bearer YOUR_DISPOSABLE_TOOL_KEY" };
  const options = {
    cursor: { url:endpoint,headers:{ Authorization:"Bearer ${env:OSMIUM_TOOL_KEY}" } },
    "gemini-cli": { httpUrl:endpoint,headers },
    antigravity: { serverUrl:endpoint,headers },
    "claude-code": { type:"http",url:endpoint,headers }
  };
  if (client === "chatgpt" || client === "claude") return { endpoint,authentication:"OAuth" };
  if (!Object.hasOwn(options,client)) throw new Error("Choose cursor, gemini-cli, antigravity, claude-code, chatgpt, or claude.");
  return { mcpServers:{ osmiumvault:options[client] } };
}

async function main() {
  if (!command || command === "--help") { console.log(usage); return; }
  const { OSMIUM_URL,OSMIUM_TOOL_KEY,OSMIUM_COLLECTION_ID } = process.env;
  if (!OSMIUM_URL) throw new Error("Set OSMIUM_URL to the backend URL.");
  const base = new URL(OSMIUM_URL);
  if (base.username || base.password ||
      (base.protocol!=="https:" && !(base.protocol==="http:" && ["localhost","127.0.0.1"].includes(base.hostname)))) {
    throw new Error("Use an HTTPS backend URL or a local test URL.");
  }
  if (command === "status") {
    const response = await fetch(new URL("/ready", base), {
      redirect: "error", signal: AbortSignal.timeout(10000)
    });
    if (!response.ok) throw new Error("Vault is unavailable (HTTP " + response.status + ").");
    console.log("OsmiumVault is ready.");
    return;
  }
  if (command==="config") { console.log(JSON.stringify(config(args[0],base),null,2)); return; }
  if (!OSMIUM_TOOL_KEY) throw new Error("Set OSMIUM_TOOL_KEY to a scoped tool key.");
  const headers = { Authorization:"Bearer " + OSMIUM_TOOL_KEY,"Content-Type":"application/json" };
  let url;
  let body;
  if (command==="save") {
    if (!OSMIUM_COLLECTION_ID) throw new Error("Set OSMIUM_COLLECTION_ID to a writable collection ID.");
    const content = args[0]==="--file" && args[1] ? await readFile(args[1],"utf8") : args.join(" ");
    if (!content.trim()) throw new Error("Supply text or a file.");
    url = new URL("/v1/quick-capture",base);
    body = JSON.stringify({ content,collectionId:OSMIUM_COLLECTION_ID });
  } else if (command==="search") {
    url = new URL("/v1/quick-search",base);
    url.searchParams.set("query",args.join(" "));
    if (OSMIUM_COLLECTION_ID) url.searchParams.set("collectionId",OSMIUM_COLLECTION_ID);
  } else {
    throw new Error(usage);
  }
  const response = await fetch(url,{ method:body ? "POST" : "GET",body,headers,redirect:"error",signal:AbortSignal.timeout(20000) });
  if (!response.ok) throw new Error("Vault request failed (HTTP " + response.status + ").");
  console.log(JSON.stringify(await response.json(),null,2));
}
main().catch(error => { console.error(error.message); process.exitCode=1; });
