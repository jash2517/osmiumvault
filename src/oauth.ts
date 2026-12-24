import { z } from "zod";
import { Problem } from "./input.js";

export const clientId = z.uuid();
const claimsSchema = z.object({
  sub: z.uuid(),
  client_id: clientId.nullish(),
  iss: z.string().optional(),
  aud: z.union([z.string(), z.array(z.string())]).optional()
});

export function verifiedClaims(token: string) {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) throw new Error("Malformed JWT");
    return claimsSchema.parse(JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8")));
  } catch {
    throw new Problem(401, "Invalid session claims");
  }
}

export type ConnectorOAuth = {
  issuer: string;
  resource: string;
  metadata: string;
  authorization: (token: string, authorizationId: string, decision?: "approve" | "deny") => Promise<unknown>;
};

const authorizationDetails = z.object({
  authorization_id: z.string().regex(/^[a-zA-Z0-9_-]{16,128}$/),
  client: z.object({ id: clientId, name: z.string().nullable().optional() }).passthrough(),
  user: z.object({ id: z.uuid() }).passthrough(),
  scope: z.string(),
  redirect_uri: z.string()
});
const redirect = z.object({ redirect_url: z.url().refine(value => {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return !url.username && !url.password &&
    (url.protocol === "https:" || (local && url.protocol === "http:"));
}) });

export function connectorOAuth(resourceUrl: string, projectUrl: string, publishableKey: string): ConnectorOAuth {
  const url = new URL(resourceUrl);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  const validScheme = url.protocol === "https:" || (local && url.protocol === "http:");
  if (!validScheme || url.pathname !== "/mcp" || url.search || url.hash || url.username || url.password) {
    throw new Error("MCP_PUBLIC_URL must be the canonical HTTPS /mcp endpoint");
  }
  const issuer = new URL("/auth/v1", projectUrl).href;
  return {
    issuer, resource: url.href, metadata: new URL("/.well-known/oauth-protected-resource/mcp", url).href,
    async authorization(token, authorizationId, decision) {
      const suffix = decision ? "/consent" : "";
      const response = await fetch(issuer + "/oauth/authorizations/" + authorizationId + suffix, {
        method: decision ? "POST" : "GET",
        headers: { apikey: publishableKey, Authorization: "Bearer " + token, "Content-Type": "application/json" },
        body: decision ? JSON.stringify({ action: decision }) : undefined,
        signal: AbortSignal.timeout(8000)
      });
      if (!response.ok) throw new Problem(502, "Supabase rejected the OAuth authorization request");
      const data: unknown = await response.json();
      const parsed = (decision ? redirect : z.union([redirect, authorizationDetails])).safeParse(data);
      if (!parsed.success) throw new Problem(502, "Unexpected OAuth authorization response");
      return parsed.data;
    }
  };
}

