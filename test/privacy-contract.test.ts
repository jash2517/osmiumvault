import assert from "node:assert/strict";
import { test } from "node:test";
import { guard, Problem } from "../src/input.js";
function expectBlocked(value: string) {
  assert.throws(() => guard(["Safe title", value]), (error: unknown) =>
    error instanceof Problem && error.status === 422 && !error.message.includes(value));
}

test("Reject pasted OsmiumVault keys without echoing them", () => {
  expectBlocked("ovk_" + "a".repeat(43));
});

test("Screen project-scoped OpenAI credentials in notes", () => {
  expectBlocked("sk-proj-" + "x".repeat(24));
});
