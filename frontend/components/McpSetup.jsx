import { useState } from "react";

const choices = {
  "Claude Code": {
    field: "url",
    file: "the project's .mcp.json",
    type: "http",
    key: "${OSMIUM_TOOL_KEY}",
    check:
      "Run claude mcp list in the project, then ask Claude Code to call list_collections.",
  },
  "Claude Desktop": {
    stdio: true,
    file: "Claude Desktop → Settings → Developer → Edit Config",
    check:
      "Use an absolute path to the bridge script, then fully quit and reopen Claude Desktop. Ask it to call list_collections.",
  },
  Cursor: {
    field: "url",
    file: "your user-level .cursor/mcp.json",
    key: "${env:OSMIUM_TOOL_KEY}",
    check:
      "Launch Cursor with OSMIUM_TOOL_KEY in its environment and check the tools in Cursor Settings.",
  },
  "Gemini CLI": {
    field: "httpUrl",
    file: "your user-level .gemini/settings.json",
    check: "Run /mcp in Gemini CLI to see the server and its tools.",
  },
  Antigravity: {
    field: "serverUrl",
    file: "your private MCP configuration opened from the MCP panel",
    check:
      "Reload the server in the MCP panel and check that its tools appear.",
  },
  "Claude web": {
    oauth: true,
    check:
      "Open Settings → Connectors, add a custom connector, and complete the collection access screen.",
  },
  ChatGPT: {
    oauth: true,
    check:
      "Open the custom MCP app setup for your workspace, paste the endpoint, and complete OAuth authorization.",
  },
};

const apiUrl = process.env.NEXT_PUBLIC_VAULT_API_URL || "http://127.0.0.1:3001";
const publicEndpoint = process.env.NEXT_PUBLIC_MCP_URL;

function safeEndpoint(value) {
  try {
    const url = new URL(value);
    if (
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      url.pathname !== "/mcp"
    )
      return "";
    if (
      url.protocol === "https:" ||
      (url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname))
    )
      return url.href;
  } catch {}
  return "";
}

export default function McpSetup({ manual = false }) {
  const clients = Object.keys(choices).filter(
    (client) => Boolean(choices[client].oauth) !== manual,
  );
  const [name, setName] = useState(clients[0]);
  const [feedback, setFeedback] = useState("");
  const profile = choices[name];
  let endpoint = safeEndpoint(
    publicEndpoint || apiUrl.replace(/\/+$/, "") + "/mcp",
  );
  if (
    profile.oauth &&
    (!publicEndpoint ||
      !endpoint.startsWith("https://") ||
      /^(localhost|127\.0\.0\.1|\[::1\])$/.test(new URL(endpoint).hostname))
  )
    endpoint = "";
  const snippet = !endpoint
    ? ""
    : profile.oauth
      ? endpoint
      : profile.stdio
        ? JSON.stringify(
            {
              mcpServers: {
                osmiumvault: {
                  command: "node",
                  args: [
                    "ABSOLUTE_PATH_TO_OSMIUMVAULT/scripts/osmium-desktop.mjs",
                  ],
                  env: {
                    OSMIUM_MCP_URL: endpoint,
                    OSMIUM_TOOL_KEY: "YOUR_SCOPED_API_KEY",
                  },
                },
              },
            },
            null,
            2,
          )
        : JSON.stringify(
            {
              mcpServers: {
                osmiumvault: {
                  ...(profile.type ? { type: profile.type } : {}),
                  [profile.field]: endpoint,
                  headers: {
                    Authorization:
                      "Bearer " + (profile.key ?? "YOUR_SCOPED_API_KEY"),
                  },
                },
              },
            },
            null,
            2,
          );

  async function copy() {
    try {
      await navigator.clipboard.writeText(snippet);
      setFeedback("Copied.");
    } catch {
      setFeedback("Clipboard unavailable. Select and copy the text manually.");
    }
  }

  return (
    <div className="vault-inset mcp-setup">
      <div className="vault-section-head">
        <div>
          <h2>{manual ? "Manual MCP configuration" : "Connect an AI tool"}</h2>
          <p className="account-note">
            {manual
              ? "Use a scoped key with local tools or custom clients."
              : "Start in your AI app, then sign in to OsmiumVault and approve the collections it can access."}
          </p>
        </div>
        <label>
          AI tool{" "}
          <select
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setFeedback("");
            }}
          >
            {clients.map((client) => (
              <option key={client}>{client}</option>
            ))}
          </select>
        </label>
      </div>
      {!endpoint ? (
        <p className="account-note">
          {profile.oauth
            ? "Hosted connections will be available once this vault has a public HTTPS MCP endpoint with OAuth enabled."
            : "Configure a valid MCP endpoint to generate setup instructions."}
        </p>
      ) : (
        <>
          <ol>
            <li>
              {profile.oauth
                ? "Use OAuth authentication with the endpoint below."
                : "Create a dedicated API key in Advanced setup and grant only the collections this tool needs."}
            </li>
            {!profile.oauth && (
              <li>
                Merge the <code>osmiumvault</code> entry into {profile.file}.{" "}
                {profile.key
                  ? "Set OSMIUM_TOOL_KEY in the environment that launches the client."
                  : "Replace YOUR_SCOPED_API_KEY in your private config and keep that config out of source control."}
              </li>
            )}
            <li>{profile.check}</li>
          </ol>
          <pre className="mcp-snippet">
            <code>{snippet}</code>
          </pre>
          <div className="vault-actions">
            <button onClick={copy}>
              {profile.oauth ? "Copy MCP URL" : "Copy configuration"}
            </button>
            {feedback && (
              <span className="account-note" role="status">
                {feedback}
              </span>
            )}
          </div>
        </>
      )}
    </div>
  );
}
