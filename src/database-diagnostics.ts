const transportCodes = new Set([
  "EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "ECONNRESET", "EHOSTUNREACH",
  "ENETUNREACH", "ETIMEDOUT", "EPIPE",
  "DEPTH_ZERO_SELF_SIGNED_CERT", "SELF_SIGNED_CERT_IN_CHAIN",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE", "UNABLE_TO_GET_ISSUER_CERT",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY", "CERT_HAS_EXPIRED",
  "CERT_NOT_YET_VALID", "ERR_TLS_CERT_ALTNAME_INVALID",
]);

export function databaseErrorCode(error: unknown): string {
  if (typeof error === "object" && error !== null && "code" in error) {
    const { code } = error;
    if (typeof code === "string" &&
        (/^[A-Z0-9]{5}$/.test(code) || transportCodes.has(code))) {
      return code;
    }
  }
  // pg-pool reports these timeouts without a code.
  if (error instanceof Error &&
      (error.message === "timeout exceeded when trying to connect" ||
       error.message === "Connection terminated due to connection timeout")) {
    return "DB_CONNECT_TIMEOUT";
  }
  return "DB_ERROR_UNKNOWN";
}
