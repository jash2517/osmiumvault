import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { test } from "node:test";
import { PGlite } from "@electric-sql/pglite";
import { vector } from "@electric-sql/pglite-pgvector";
import { AccountAI } from "../src/byok.js";
import { Vault } from "../src/vault.js";
import { Worker } from "../src/worker.js";
import { search } from "../src/input.js";

test("BYOK isolates owners, jobs, cached vectors and billing failures", async t => {
  const db = new PGlite({ extensions: { vector } });
  t.after(() => db.close());
  for (const name of (await readdir("migrations")).filter(n => n.endsWith(".sql")).sort()) {
    await db.exec(await readFile("migrations/" + name, "utf8"));
  }
  const pool = { query: db.query.bind(db), connect: async () => ({ query: db.query.bind(db), release() {} }) };
  const calls: string[] = [];
  let failure = 0;
  const ai = new AccountAI(pool as never, "ab".repeat(32), "fixture", async (_, options) => {
    calls.push(new Headers(options?.headers).get("Authorization")!);
    if (failure) return Response.json({ error: { code: failure === 429 ? "credit_balance_exhausted" : "invalid_api_key" } }, { status: failure });
    return Response.json({ data: [{ embedding: Array(1536).fill(1) }] });
  });
  const vault = new Vault(pool as never, undefined, { ai, asyncEmbedding: true });
  const worker = new Worker(pool as never, { ai, webhookDestinations: new Set() });
  const a = { ownerId: randomUUID() }, b = { ownerId: randomUUID() };
  const { id } = await vault.saveCollection(a, { name: "Lab", description: "" });
  const save = (title: string) => vault.save(a, { collectionId: id, title, content: "Car parking", tags: [] });
  const find = (query: string) => vault.list(a, search.parse({ query }));
  await save("Before");
  assert.equal((await find("Car")).length, 1);
  await ai.change(a.ownerId, "fixture-first");
  assert.equal((await ai.status(b.ownerId)).status, "off");
  await worker.step();
  assert.deepEqual(calls, []);
  await ai.change(b.ownerId, "fixture-second");
  await save("After");
  await worker.step();
  assert.equal((await find("automobile")).length, 1);
  await vault.list(b, search.parse({ query: "automobile" }));
  assert.deepEqual(calls, ["Bearer fixture-first", "Bearer fixture-first", "Bearer fixture-second"]);
  assert.ok(!JSON.stringify((await db.query("SELECT * FROM osmiumvault.openai_keys")).rows).includes("fixture-"));
  await vault.queueCapture(a, id, "We decided to use a bicycle.", randomUUID());
  failure = 429;
  await worker.step();
  assert.equal((await ai.status(a.ownerId)).status, "credits");
  assert.equal((await ai.status(b.ownerId)).status, "enabled");
  assert.deepEqual((await db.query("SELECT status,attempts,payload FROM osmiumvault.jobs WHERE kind='extract'")).rows,
    [{ status: "failed", attempts: 1, payload: {} }]);
  assert.equal((await find("automobile")).length, 0);
  assert.equal((await find("parking")).length, 2);
  assert.equal(calls.length, 4);
  await ai.change(a.ownerId, "replacement");
  failure = 401;
  assert.equal((await find("parking")).length, 2);
  assert.equal((await ai.status(a.ownerId)).status, "invalid");
  await ai.change(a.ownerId, "third");
  await save("Disconnected");
  await ai.change(a.ownerId);
  await worker.step();
  assert.equal(calls.length, 5);
  assert.equal((await ai.status(a.ownerId)).status, "off");

  await ai.change(a.ownerId, "graph-fixture");
  failure = 429;
  const graphMemory = await save("NASA Observatory");
  assert.equal(await worker.step(), true);
  assert.equal((await ai.status(a.ownerId)).status, "credits");
  const { rows: entities } = await db.query(
    "SELECT entity FROM osmiumvault.memory_entities WHERE memory_id=$1", [graphMemory.id]);
  assert.ok(entities.some((row: { entity: string }) => row.entity === "nasa"));
});
