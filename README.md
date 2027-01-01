# OsmiumVault

> **One memory. Every AI.** A private, searchable memory layer for people who work across AI assistants. Save a decision once, choose which connected tools can access it, and carry it between assistants.

## Overview

You shouldn't have to remember everything.

OsmiumVault does.

↓ Build your second brain

**[Open OsmiumVault](https://osmiumvault.onrender.com/)**

## Preview

<div align="center">
  <img src="frontend/public/keyhole-constellation.png" alt="OsmiumVault keyhole constellation logo" width="160" />
</div>

### Product demo video

[▶ Watch the OsmiumVault hero demo (MP4)](https://github.com/jash2517/osmiumvault/blob/main/frontend/public/osmiumvault-hero-enhanced-1080p.mp4)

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

## How It Works

```mermaid
flowchart TB
  AI[AI apps: Claude, Codex, Antigravity] -->|MCP + OAuth| API[OsmiumVault backend]
  Vault[My Vault] -->|REST + account session| API
  API --> Gate[Authentication and collection permissions]
  Gate --> DB[(PostgreSQL)]
```

Both My Vault and connected AI apps use the same backend and database. The backend checks account identity and collection permissions before allowing each read or write.

## Future Improvements

- Expand supported AI clients with tested install and browser-connect flows.
- Add typed links and clearer relationship views to make the manual memory graph more useful.
- Improve backup and restore with scheduled exports and a clearer import preview.

## Author & License

**Author:** [jash2517](https://github.com/jash2517)

**License:** [MIT](LICENSE)

Developer references: [REST API](docs/api.md) · [Architecture](docs/architecture.md) · [Plugin setup](docs/plugins.md) · [Development](docs/development.md) · [Production](docs/production.md)

