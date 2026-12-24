import { useState } from "react";

const clients = {
  Claude:
    "Install from the GitHub marketplace, open the OsmiumVault plugin, and select Connect. In Claude Code, open /mcp to authenticate.",
  Codex:
    "Install from the GitHub marketplace, start a new session, and follow the sign-in prompt for the installed OsmiumVault server.",
  Antigravity:
    "Install from GitHub, open the installed plugin, and select Authenticate for the OsmiumVault server.",
};
const publicEndpoint = process.env.NEXT_PUBLIC_MCP_URL;

function hostedEndpoint(value) {
  try {
    const url = new URL(value);
    if (
      url.protocol === "https:" &&
      url.href === url.origin + "/mcp" &&
      !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
    )
      return url.href;
  } catch {}
  return "";
}

export default function McpSetup() {
  const [name, setName] = useState("Claude");
  const [feedback, setFeedback] = useState("");
  const endpoint = hostedEndpoint(publicEndpoint);

  return (
    <div className="vault-inset mcp-setup">
      <div className="vault-section-head">
        <div>
          <h2>Connect an AI tool</h2>
          <p className="account-note">
            Install the plugin in your AI app, then connect it to your vault.
          </p>
        </div>
        <label>
          AI tool
          <select
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setFeedback("");
            }}
          >
            {Object.keys(clients).map((client) => (
              <option key={client}>{client}</option>
            ))}
          </select>
        </label>
      </div>
      {!endpoint ? (
        <p className="account-note">
          Hosted connections are unavailable on this instance.
        </p>
      ) : (
        <>
          <ol>
            <li>
              <a href="https://github.com/jash2517/osmiumvault#install-the-osmiumvault-plugin">
                Open GitHub installation instructions
              </a>
              .
            </li>
            <li>{clients[name]}</li>
            <li>
              Sign in to OsmiumVault in the browser and approve the collections
              the app can access.
            </li>
          </ol>
          {name === "Claude" && (
            <button
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(endpoint);
                  setFeedback("Server URL copied.");
                } catch {
                  setFeedback(endpoint);
                }
              }}
            >
              Copy server URL
            </button>
          )}
          {feedback && <p role="status">{feedback}</p>}
        </>
      )}
    </div>
  );
}
