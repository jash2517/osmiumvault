# OsmiumVault
MCP endpoint **http://127.0.0.1:3001/mcp**
Local development release. Run the OsmiumVault backend on this computer before connecting. Installing these plugins alone does not start the server.

This private repository requires GitHub read access. If your client cannot authenticate to GitHub, clone the repository with Git first and install from the clean checkout. Never install directly from a working folder containing secrets.

Install one integration per client. Remove duplicate manual OsmiumVault entries before enabling a plugin. Create a dedicated scoped key in My Vault → Connected tools. Grant only the collections you need. Keep each key in the client's private settings. No OpenAI key is needed.

## Claude Code
Run in Claude Code chat
```
/plugin marketplace add jash2517/osmiumvault
/plugin install osmiumvault@osmiumvault-tools
/reload-plugins
```

In a compatible Claude desktop plugin marketplace use Add marketplace → jash2517/osmiumvault → Sync → OsmiumVault → Install. Enter your Claude tool key in the sensitive plugin setting. If your Desktop version lacks this flow use My Vault's Claude Desktop bridge instructions.

## Codex
Set OSMIUM_CODEX_KEY privately in the environment that launches Codex and restart it. Run these commands in your terminal.
```
codex plugin marketplace add https://github.com/jash2517/osmiumvault.git
codex plugin add osmiumvault@osmiumvault-tools
```

Start a new session. Use $vault-recall, $vault-save or $vault-context.

## Antigravity
Run `agy plugin install https://github.com/jash2517/osmiumvault`. Open Plugins → Installed → OsmiumVault → Configure, supply your Antigravity tool key, then enable the plugin.

## Check the handoff
Grant Claude write and the other agents read on the same test collection named Shared. In Claude use /osmiumvault:vault-save Save in Shared that Juniper uses PostgreSQL. In another agent ask “Use OsmiumVault to recall the Juniper database decision from Shared and give me its memory ID.” Compare both IDs and check My Vault → Audit log. Verify an unrelated private collection is absent from list_collections. Revoke individual keys in Connected tools when disconnecting.
