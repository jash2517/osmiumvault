import assert from "node:assert/strict";
import { test } from "node:test";
import { graph, hygiene, transfer } from "../src/review.js";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const now = Date.UTC(2026, 0, 1);
const first = { id, title: "Language", content: "Use Rust", tags: ["Lab"], collectionId: id, updatedAt: new Date(now) };
const second = { ...first, id: other };

test("Keep private memory bodies out of graph node metadata", () => {
  const { nodes } = graph([first]);
  assert.equal(nodes.length, 1);
  assert.equal("content" in nodes[0], false);
  assert.equal(nodes[0].title, first.title);
});

test("Collapse equivalent tags into one graph edge", () => {
  const { links } = graph([{ ...first, tags: ["Lab", " lab "] }, { ...second, tags: ["LAB"] }]);
  assert.deepEqual(links, [{ source: id, target: other, tags: ["lab"], entities: [], weight: 1 }]);
});

test("Count shared entities alongside tags when weighting graph links", () => {
  const entities = ["postgres"];
  const { links } = graph([{ ...first, entities }, { ...second, entities }]);
  assert.equal(links[0].weight, 2);
  assert.deepEqual(links[0].entities, entities);
});

test("Keep disconnected memories visible without spurious edges", () => {
  const result = graph([first, { ...second, tags: [] }]);
  assert.equal(result.nodes.length, 2);
  assert.deepEqual(result.links, []);
});

test("Recognize formatting-only duplicates without conflict warnings", () => {
  const report = hygiene([first, { ...second, content: " USE   rust " }], 30, now);
  assert.deepEqual(report.duplicates, [{ memoryIds: [id, other] }]);
  assert.deepEqual(report.possibleConflicts, []);
});

test("Isolate duplicate detection by collection", () => {
  const report = hygiene([first, { ...second, collectionId: other }], 30, now);
  assert.deepEqual(report.duplicates, []);
});

test("Report competing contents for the same normalized topic", () => {
  const report = hygiene([first, { ...second, title: " LANGUAGE ", content: "Use Go" }], 30, now);
  assert.deepEqual(report.possibleConflicts, [{ memoryIds: [id, other] }]);
  assert.deepEqual(report.duplicates, []);
});

test("Exclude the exact staleness cutoff from overdue results", () => {
  const cutoff = now - 86400000;
  const report = hygiene([{ ...first, updatedAt: new Date(cutoff) }, { ...second, updatedAt: new Date(cutoff - 1) }], 1, now);
  assert.deepEqual(report.stale.map(item => item.memoryId), [other]);
});

test("Reject exports with missing parent collections", () => {
  const entry = { id: other, content: first.content, collectionId: id };
  assert.equal(transfer.safeParse({ version: 1, collections: [], memories: [entry] }).success, false);
  assert.equal(transfer.safeParse({ version: 1, collections: [{ id, name: "Lab" }], memories: [entry] }).success, true);
});

test("Reject repeated source IDs during vault transfer", () => {
  const parent = { id, name: "Lab" };
  const entry = { id: other, collectionId: id, content: "First" };
  assert.equal(transfer.safeParse({ version: 1, collections: [parent, parent], memories: [] }).success, false);
  assert.equal(transfer.safeParse({ version: 1, collections: [parent], memories: [entry, entry] }).success, false);
});
