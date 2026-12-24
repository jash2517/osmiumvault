import assert from "node:assert/strict";
import { test } from "node:test";
import { databaseErrorCode } from "../src/database-diagnostics.js";

test("Keep database SQLSTATE and approved network or TLS error codes", () => {
  for (const code of ["28P01", "42P01", "ECONNREFUSED", "SELF_SIGNED_CERT_IN_CHAIN"]) {
    assert.equal(databaseErrorCode({ code, message: "Sensitive connection data" }), code);
  }
});

test("Emit a fixed code for an uncoded connection timeout", () => {
  assert.equal(databaseErrorCode(new Error("timeout exceeded when trying to connect")), "DB_CONNECT_TIMEOUT");
});

test("Suppress error messages, connection strings and unrecognized codes", () => {
  const secret = "postgresql://user:password@example.invalid/database";
  for (const error of [new Error(secret), { code: secret }, { code: "01\nX" }, secret, undefined]) {
    assert.equal(databaseErrorCode(error), "DB_ERROR_UNKNOWN");
  }
});
