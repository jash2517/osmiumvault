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

test("Recognize classic and fine-grained GitHub token markers", () => {
  for (const prefix of ["ghp_", "github_pat_"]) expectBlocked(prefix + "x".repeat(24));
});

test("Block cloud access identifiers in pasted configuration", () => {
  expectBlocked("AKIA" + "Z".repeat(16));
  expectBlocked("AIza" + "x".repeat(35));
});

test("Filter private key headers before persistence", () => {
  for (const type of ["RSA ", "EC ", ""]) expectBlocked("-----BEGIN " + type + "PRIVATE KEY-----");
});

test("Prevent database connection credentials in captured text", () => {
  for (const scheme of ["postgresql", "postgres", "mysql", "mongodb+srv"]) {
    expectBlocked(scheme + "://fixture:example@db.invalid/test");
  }
  assert.doesNotThrow(() => guard(["postgresql://db.invalid/test"]));
});

test("Handle mixed case and separators in secret assignments", () => {
  for (const label of ["Password", "API-key", "client_secret", "Access Token"]) {
    expectBlocked(label + " = " + "x".repeat(12));
  }
});

test("Allow redacted placeholders in configuration examples", () => {
  assert.doesNotThrow(() => guard(["password=<redacted>", "api_key: [hidden]", "Rotate the access token"]));
});

test("Detect labeled and formatted personal number patterns", () => {
  expectBlocked("SSN: " + "000".repeat(3));
  expectBlocked(["000", "00", "0000"].join("-"));
});

test("Screen token-shaped text across multiple memory fields", () => {
  const example = ["eyJexample", "eyJexample", "example"].join(".");
  expectBlocked(example);
  assert.throws(() => guard(["Title", "Body", example]), Problem);
  assert.doesNotThrow(() => guard(["JWT authentication", "Header, payload and signature"]));
});
