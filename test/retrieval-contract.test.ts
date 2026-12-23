import assert from "node:assert/strict";
import { test } from "node:test";
import { search, context, grants, toolKey } from "../src/input.js";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

test("Apply default search pagination for an empty feed", () => {
  assert.deepEqual(search.parse({}), { query: "", limit: 30, offset: 0 });
});

test("Coerce URL pagination and reject oversized windows", () => {
  const page = search.parse({ limit: "100", offset: "24" });
  assert.equal(page.limit, 100);
  assert.equal(page.offset, 24);
  for (const args of [{ limit: 101 }, { offset: -1 }, { limit: "1.5" }]) {
    assert.equal(search.safeParse(args).success, false);
  }
});

test("Retain combined tool, project, type and tag filters", () => {
  const filters = { projectId: other, toolId: id, collectionId: id, type: "fact", tag: "lab" };
  assert.deepEqual(search.parse({ ...filters, tag: " lab " }), { ...filters, query: "", limit: 30, offset: 0 });
});

test("Separate timeline ordering from archive visibility", () => {
  const options = search.parse({ order: "updated", state: "all" });
  assert.equal(options.order, "updated");
  assert.equal(options.state, "all");
  assert.equal(search.safeParse({ order: "all" }).success, false);
});

test("Require precise timestamps for search date filters", () => {
  const from = "2026-01-01T00:00:00Z";
  assert.equal(search.parse({ from }).from, from);
  assert.equal(search.safeParse({ to: "yesterday" }).success, false);
});

test("Require a task and omit pagination from context packs", () => {
  assert.equal(context.safeParse({ query: " " }).success, false);
  assert.deepEqual(context.parse({ query: " Plan ", offset: 42, limit: 5, state: "all" }), {
    query: "Plan", tokenBudget: 2000,
  });
});

test("Enforce context token budget boundaries", () => {
  for (const tokenBudget of [127, 128, 16000, 16001]) {
    assert.equal(context.safeParse({ query: "Plan", tokenBudget }).success, [128, 16000].includes(tokenBudget));
  }
});

test("Reject conflicting grants for the same collection", () => {
  const entries = [{ collectionId: id, access: "read" }, { collectionId: id, access: "write" }];
  assert.equal(grants.safeParse(entries).success, false);
});

test("Prevent unsupported tool access levels and wildcard scopes", () => {
  assert.equal(grants.safeParse([{ collectionId: id, access: "admin" }]).success, false);
  assert.equal(grants.safeParse([{ collectionId: "*", access: "write" }]).success, false);
});

test("Preserve separate read and write scopes when naming a tool", () => {
  const entries = [{ collectionId: id, access: "read" }, { collectionId: other, access: "write" }];
  assert.deepEqual(toolKey.parse({ name: " Agent ", grants: entries }), { name: "Agent", grants: entries });
});
