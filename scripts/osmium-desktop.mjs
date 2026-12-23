import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";

const name = { name: "osmiumvault-desktop", version: "0.1.0" };
const desktop = new Server(name, { capabilities: { tools: {} } });
let connection;

function upstream() {
  if (!connection) {
    const endpoint = new URL(
      process.env.OSMIUM_MCP_URL || "http://127.0.0.1:3001/mcp",
    );
    if (
      (endpoint.protocol !== "https:" &&
        !(endpoint.protocol === "http:" && ["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))) ||
      endpoint.pathname !== "/mcp" ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash
    ) {
      throw new Error("OSMIUM_MCP_URL must point to an HTTPS or loopback HTTP /mcp endpoint.");
    }
    const key = process.env.OSMIUM_TOOL_KEY;
    if (!key || !/^ovk_[A-Za-z0-9_-]{43}$/.test(key)) {
      throw new Error(
        "Configure an OsmiumVault scoped API key in OSMIUM_TOOL_KEY.",
      );
    }
    const client = new Client(name);
    const transport = new StreamableHTTPClientTransport(endpoint, {
      requestInit: {
        headers: { Authorization: `Bearer ${key}` },
        redirect: "error",
      },
    });
    connection = client
      .connect(transport)
      .then(() => client)
      .catch(async () => {
        await client.close().catch(() => {});
        connection = undefined;
        throw new Error(
          "Could not connect to the OsmiumVault MCP endpoint. Check the backend and scoped key.",
        );
      });
  }
  return connection;
}

desktop.setRequestHandler(
  ListToolsRequestSchema,
  async ({ params }, { signal }) =>
    (await upstream()).listTools(params, { signal }),
);
desktop.setRequestHandler(
  CallToolRequestSchema,
  async ({ params }, { signal }) =>
    (await upstream()).callTool(params, undefined, { signal }),
);

desktop.onclose = () => {
  if (connection)
    void connection.then((client) => client.close()).catch(() => {});
};
await desktop.connect(new StdioServerTransport());
