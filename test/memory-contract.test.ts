import assert from "node:assert/strict";
import { test } from "node:test";
import { memory, changes, collection } from "../src/input.js";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";
const note = { collectionId: id, content: "  Remember the decision  " };

test("Normalize memory content and default missing tags", () => {
  assert.deepEqual(memory.parse(note), { collectionId: id, content: "Remember the decision", tags: [] });
});

test("Reject whitespace-only memory bodies even with titles", () => {
  assert.equal(memory.safeParse({ ...note, title: "Draft", content: "   " }).success, false);
});

test("Enforce the memory body size boundary", () => {
  const body = "x".repeat(24000);
  assert.equal(memory.parse({ ...note, content: body }).content.length, 24000);
  assert.equal(memory.safeParse({ ...note, content: body + "x" }).success, false);
});

test("Preserve the five supported memory types", () => {
  for (const type of ["fact", "preference", "snippet", "decision", "project_context"]) {
    assert.equal(memory.parse({ ...note, type }).type, type);
  }
  assert.equal(memory.safeParse({ ...note, type: "unknown" }).success, false);
});

test("Keep project assignment independent of collection identity", () => {
  const item = memory.parse({ ...note, projectId: other });
  assert.equal(item.collectionId, id);
  assert.equal(item.projectId, other);
  assert.deepEqual(changes.parse({ projectId: null }), { projectId: null });
});

test("Validate importance as a whole number from zero to five", () => {
  for (const importance of [-1, 0, 2.5, 5, 6]) {
    assert.equal(changes.safeParse({ importance }).success, importance === 0 || importance === 5);
  }
});

test("Distinguish explicit unpinning from an empty patch", () => {
  assert.deepEqual(changes.parse({ pinned: false }), { pinned: false });
  assert.equal(changes.safeParse({}).success, false);
  assert.equal(changes.safeParse({ ownerId: other }).success, false);
});

test("Require time zones for expiry and allow clearing expiry", () => {
  const expiresAt = "2030-05-14T12:30:00+05:30";
  assert.equal(changes.parse({ expiresAt }).expiresAt, expiresAt);
  assert.equal(changes.safeParse({ expiresAt: expiresAt.slice(0, 19) }).success, false);
  assert.equal(changes.parse({ expiresAt: null }).expiresAt, null);
});

test("Bound tag count and individual tag length", () => {
  const tags = Array.from({ length: 20 }, (_, i) => "tag" + i);
  assert.deepEqual(memory.parse({ ...note, tags }).tags, tags);
  assert.equal(changes.safeParse({ tags: [...tags, "extra"] }).success, false);
  assert.equal(changes.safeParse({ tags: ["x".repeat(49)] }).success, false);
});

test("Trim collection names and reject blank names", () => {
  assert.deepEqual(collection.parse({ name: " Lab " }), { name: "Lab", description: "" });
  assert.equal(collection.safeParse({ name: "  " }).success, false);
});
