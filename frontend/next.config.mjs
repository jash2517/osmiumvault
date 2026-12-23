// Static exports bake public values into the JavaScript bundle.
if (process.env.OSMIUM_HOSTED_BUILD === "1") {
  const api = new URL(process.env.NEXT_PUBLIC_VAULT_API_URL);
  if (api.protocol !== "https:" || api.href !== api.origin + "/" ||
      ["localhost", "127.0.0.1", "[::1]"].includes(api.hostname)) {
    throw new Error("Set NEXT_PUBLIC_VAULT_API_URL to the deployed HTTPS origin.");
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
