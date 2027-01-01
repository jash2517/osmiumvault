# OsmiumVault

> **One memory. Every AI.** A private, searchable memory layer for people who work across AI assistants. Save a decision once, choose which connected tools can access it, and carry it between assistants.

## Overview

You shouldn't have to remember everything.OsmiumVault does.<br>
Build your second brain → [**Open OsmiumVault**](https://osmiumvault.onrender.com/)

## Preview

<div align="center">
  <a href="https://github.com/jash2517/osmiumvault/raw/main/frontend/public/keyhole-constellation.png">
    <img src="frontend/public/keyhole-constellation.png" alt="OsmiumVault keyhole constellation logo" width="160" />
  </a>
  <p>
    <a href="https://osmiumvault.onrender.com/" target="_blank" rel="noopener noreferrer"><strong>🌐 View live deployment: https://osmiumvault.onrender.com/</strong></a>
  </p>
</div>

> **Live deployment:** [https://osmiumvault.onrender.com/](https://osmiumvault.onrender.com/)
> **Local development:** Start the API and website with the instructions in [docs/development.md](docs/development.md).

## Product demo video

https://github.com/user-attachments/assets/9de9bec9-f980-4bc2-81e9-a6de7d93ada2

> Decide it once, recall it where you code next. OsmiumVault is shared memory for your coding assistants. Own your context.
<details>
<summary><strong>✨ More demos and visuals (click to open)</strong></summary>
<br>

**⚡ quick demo**

https://github.com/user-attachments/assets/6503722d-ac1e-491e-b40c-836137d97f00

**🖼️ OsmiumVault at a Glance**

<table>
<tr>
<th width="50%">🧠 Save, share, control</th>
<th width="50%">🔑 Own your context</th>
</tr>
<tr>
<td><a href="assets/osmiumvault-launch-grid.png"><img src="assets/osmiumvault-launch-grid.png" alt="OsmiumVault: save, share and control memory" width="100%"></a></td>
<td><a href="assets/osmiumvault-own-your-context.png"><img src="assets/osmiumvault-own-your-context.png" alt="OsmiumVault: own your context" width="100%"></a></td>
</tr>
</table>

<sub>Click an image to view it full size.</sub>

</details>

## Product flow

### Save here → Recall there → See it in your vault

1. Connect Claude and GPT to OsmiumVault, then approve the collection each app may use.
2. In Claude, save a project decision: “Use PostgreSQL for the project database.”
3. Open My Vault and see that decision in the approved collection.
4. In GPT, ask it to recall the project database decision from that collection.

Both assistants use the same private backend. Each can access only the collections approved for its connection.

## Key Features

- **Shared memory:** Save a decision once and recall it from another connected AI app.
- **Per-app permissions:** Approve which collections each connected app can read or change.
- **Structured memories:** Organize facts, preferences, decisions, snippets, and project context.
- **Search:** Find memories by keywords and narrow results with collection, project, tag, type, date, and tool filters.
- **Your data:** Review, edit, archive, restore, and export memories as JSON or Markdown.

## Tech Stack

Next.js and React · Node.js and TypeScript · MCP over Streamable HTTP · PostgreSQL and Supabase Auth · Render

| Category | Technologies |
|---|---|
| **Framework & runtime** | Next.js, React, Node.js, Express |
| **Language** | TypeScript, JavaScript |
| **Database & identity** | PostgreSQL, Supabase Auth |
| **AI connection** | Model Context Protocol (MCP), Streamable HTTP, OAuth |
| **Hosting** | Render |

## Getting Started

1. [Create an OsmiumVault account](https://osmiumvault.onrender.com/signup).
2. Install the plugin for your AI coding agent.

### Claude Code

Start a fresh Claude Code session, then run:

```bash
/plugin marketplace add jash2517/osmiumvault
/plugin install osmiumvault@osmiumvault-tools
```

### Codex CLI

```bash
codex plugin marketplace add https://github.com/jash2517/osmiumvault.git
codex plugin add osmiumvault@osmiumvault-tools
```

### Antigravity

```bash
agy plugin install https://github.com/jash2517/osmiumvault
```

3. In the installed client, connect OsmiumVault and sign in through the browser.
4. Review the consent screen and approve the collections this app needs. Grant read and write access to an app that saves memories; use read-only access for an app that only recalls them.
5. Try the same collection in two connected apps:

```text
Save this decision in my Projects collection: the app uses PostgreSQL.
Recall the database decision from my Projects collection.
```

The saved memory will also appear in My Vault. The supported plugin flow uses browser OAuth; you do not need to create or copy an API key.

## Project Structure

- `frontend/` — landing page, sign-in, and My Vault.
- `src/` — REST API, MCP server, authorization, memory services, and worker.
- `migrations/` — PostgreSQL schema migrations.
- `plugins/` — Claude Code, Codex, and Antigravity plugin packages.
- `docs/` — API, architecture, development, plugin, and production guides.

```text
osmiumvault/
├── src/          # REST API, MCP server, auth, memories, and worker
├── frontend/     # Landing page, sign-in, and My Vault
├── plugins/      # AI client plugin packages
├── migrations/   # PostgreSQL schema migrations
└── docs/         # API and project guides
```

## How It Works

```mermaid
flowchart TB
  AI[AI apps: Claude, Codex, Antigravity] -->|MCP + OAuth| API[OsmiumVault backend]
  Vault[My Vault] -->|REST + account session| API
  API --> Gate[Authentication and collection permissions]
  Gate --> DB[(PostgreSQL)]
```

Both My Vault and connected AI apps use the same backend and database. The backend checks account identity and collection permissions before allowing each read or write.

1. Connect an AI app to the remote MCP server and sign in with browser OAuth.
2. Approve the collections that app may access.
3. The app reads or writes a memory through the OsmiumVault backend.
4. The backend checks permissions and stores or retrieves the memory from PostgreSQL; My Vault shows the same account data.

## Future Improvements

- **Permissioned cross-user memory sharing:** Let people share selected memories or project collections with collaborators, with explicit read or write grants, revocation, and an audit trail for every shared access.
- **Adaptive cross-agent context orchestration:** Build task-aware context packs for each connected assistant, respect collection permissions and model context budgets, and show users why each memory was included.
- **Traceable memory provenance:** Connect memories to their source assistant, project, revisions, and related decisions so users can follow how shared knowledge changes over time.

## Author & License

**Author:** [jash2517](https://github.com/jash2517)\
**Project:** OsmiumVault\
**License:** [MIT](LICENSE)\
Developer references: [REST API](docs/api.md) · [Architecture](docs/architecture.md) · [Plugin setup](docs/plugins.md) · [Development](docs/development.md) · [Production](docs/production.md)
