# Connect OsmiumVault

Hosted MCP endpoint **https://osmiumvault-api.onrender.com/mcp**

Install from the private GitHub repository with an account that has read access. Each app connects separately to the same OsmiumVault account. When the browser opens, sign in and approve only the collections that app needs.

## Claude

In Claude Code, add and install the plugin, then reload it.

```text
/plugin marketplace add jash2517/osmiumvault
/plugin install osmiumvault@osmiumvault-tools
/reload-plugins
```

In Claude's plugin interface, select **Connect** for OsmiumVault. In Claude Code, open **/mcp**, choose OsmiumVault, and follow its authentication prompt.

## Codex

```bash
codex plugin marketplace add https://github.com/jash2517/osmiumvault.git
codex plugin add osmiumvault@osmiumvault-tools
```

Start a new session, select the installed OsmiumVault server, and complete its browser sign-in when prompted.

## Antigravity

```bash
agy plugin install https://github.com/jash2517/osmiumvault
```

Open **Plugins → Installed → OsmiumVault** or **/mcp** in the CLI, then choose **Authenticate** and follow the browser flow.

## Save and recall

Allow read/write in the app where you want to save and read-only in a second app. Share the same collection with both. Ask the first app to save a decision, confirm the entry in My Vault, then ask the second app to recall the title and compare the memory ID. Edit the grants or disconnect an app in **My Vault → Connected tools**.
