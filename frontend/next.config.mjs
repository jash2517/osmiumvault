// Static exports bake public values into the JavaScript bundle.
if (process.env.OSMIUM_HOSTED_BUILD === "1") {
  const apiValue = process.env.NEXT_PUBLIC_VAULT_API_URL?.trim();
  if (!apiValue) {
    throw new Error(
      "Hosted build is missing NEXT_PUBLIC_VAULT_API_URL. Set it to the deployed API origin in Render and rebuild.",
    );
  }

  let api;
  try {
    api = new URL(apiValue);
  } catch {
    throw new Error(
      "NEXT_PUBLIC_VAULT_API_URL must be a valid deployed HTTPS origin.",
    );
  }
  if (api.protocol !== "https:" || api.href !== api.origin + "/" ||
      ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname)) {
    throw new Error("Set NEXT_PUBLIC_VAULT_API_URL to the deployed HTTPS origin.");
  }

  if (!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID?.trim()) {
    throw new Error(
      "Hosted build is missing NEXT_PUBLIC_GOOGLE_CLIENT_ID. Set the existing Google Web client ID in Render and rebuild.",
    );
  }

  const mcp = process.env.NEXT_PUBLIC_MCP_URL;
  if (mcp && mcp !== api.origin + "/mcp") {
    throw new Error("Use the same API origin with /mcp for the hosted connector.");
  }
}

export default {
  output: "export",
  outputFileTracingRoot: import.meta.dirname,
  devIndicators: false,
  experimental: { cpus: 2 },
};
