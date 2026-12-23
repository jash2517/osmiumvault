import assert from "node:assert/strict";
import { test } from "node:test";
import { search, context, grants, toolKey } from "../src/input.js";
const id = "11111111-1111-4111-8111-111111111111";
const other = "22222222-2222-4222-8222-222222222222";

test("Apply default search pagination for an empty feed", () => {
  assert.deepEqual(search.parse({}), { query: "", limit: 30, offset: 0 });
});
