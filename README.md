# OsmiumVault

> **One memory. Every AI.** A private, searchable memory layer for people who work across AI assistants. Save a decision once, choose which connected tools can access it, and carry it between assistants.

---

## Overview

OsmiumVault keeps project decisions, preferences, and useful context in one user-controlled vault. Claude, GPT, Codex, Antigravity, and other supported MCP clients connect to the same backend, subject to the collections the user approves. The website provides account access and memory management; it is not a separate memory store.

## Preview

<div align="center">
  <img src="frontend/public/keyhole-constellation.png" alt="OsmiumVault keyhole constellation logo" width="160" />
  <p><a href="https://osmiumvault.onrender.com/"><strong>🌐 Open the live OsmiumVault website</strong></a></p>
</div>

> **Live deployment:** [Open OsmiumVault](https://osmiumvault.onrender.com/)
> **API readiness:** [Check the hosted API](https://osmiumvault-api.onrender.com/ready)
> **Local development:** Follow the existing [Local development](#local-development) guide below.

### Product demo video

[▶ Watch the OsmiumVault hero demo (MP4)](https://github.com/jash2517/osmiumvault/blob/main/frontend/public/osmiumvault-hero-enhanced-1080p.mp4)

The live site also shows the looping hero animation at [osmiumvault.onrender.com](https://osmiumvault.onrender.com/).

## Product flow

### Save here → Recall there → See it in your vault

1. Connect Claude and GPT to OsmiumVault, then approve the collection each app may use.
2. In Claude, save a project decision: “Use PostgreSQL for the project database.”
3. Open My Vault and see that decision in the approved collection.
4. In GPT, ask it to recall the project database decision from that collection.

Both assistants use the same private backend. Each can access only the collections approved for its connection.

## Start here: connect an AI coding agent

The source and plugin repository [`jash2517/osmiumvault`](https://github.com/jash2517/osmiumvault) is public, so no special GitHub access is needed to install it. Using the hosted vault still requires an OsmiumVault account and a supported client that can install plugins and connect to remote MCP servers. Plugin release **1.1.1** uses the hosted endpoint `https://osmiumvault-api.onrender.com/mcp`. Making the source public does not make users' vaults or memories public.

### Claude Code

Run these commands in Claude Code:

```text
/plugin marketplace add jash2517/osmiumvault
/plugin install osmiumvault@osmiumvault-tools
/reload-plugins
```

Open `/mcp`, choose OsmiumVault, and complete **Connect** in the browser.

### Codex CLI

Run these commands in a terminal:

```bash
codex plugin marketplace add https://github.com/jash2517/osmiumvault.git
codex plugin add osmiumvault@osmiumvault-tools
```

Start a fresh Codex session, choose the OsmiumVault server, and finish its browser sign-in.

### Antigravity

```bash
agy plugin install https://github.com/jash2517/osmiumvault
```

Open the installed OsmiumVault plugin or MCP panel, choose **Authenticate**, and finish the browser sign-in.

### Connect and approve access

1. Sign in to the OsmiumVault account you use for My Vault.
2. Check the client name on the consent screen.
3. Approve only the collections that client needs. Grant **Read and write** to an app that saves memories; grant **Read only** to an app that only recalls them.
4. In one AI app, ask it to save a decision to the approved collection. Open My Vault and confirm the memory is there.
5. In another connected app with access to that same collection, ask it to recall the decision. Compare the result with My Vault.

No user-created or copied API key is needed for the supported OAuth plugin flow. My Vault keeps advanced scoped API keys for direct MCP clients, scripts, and integrations that do not support the OAuth plugin flow.

Example prompts:

```text
Save this decision in my Projects collection: the app uses PostgreSQL.
Recall the database decision from my Projects collection.
```

## How it works

```text
Claude / Codex / Antigravity / other MCP clients
                  │ OAuth or scoped MCP credential
                  ▼
          Remote MCP endpoint
                  │
          OsmiumVault backend ◄──── REST API ◄──── Website / My Vault
                  │
       Authentication, permissions,
        validation, search, audit
                  │
        PostgreSQL (private schema)
```

The backend is the single authority for memory data and access rules. MCP clients and the website use different interfaces to the same backend. Memory contents are never sent directly from one AI vendor to another; each client retrieves only what the account owner has granted it.

## Tech stack

| Category | Technologies |
|---|---|
| **Website** | Next.js 16, React 19, static export |
| **Backend** | Node.js 22+, TypeScript, Express 5 |
| **AI connection** | Model Context Protocol (MCP), Streamable HTTP, OAuth |
| **Database and identity** | PostgreSQL, Supabase Auth |
| **Hosting** | Render for website and API |

## What the product includes

- Account signup, email/password login, Google login, and a protected My Vault.
- Memory create, edit, delete, pin, archive, restore, version history, undo, and duplicate merge.
- Memory types: `fact`, `preference`, `decision`, `snippet`, and `project_context`.
- Collections for access control; projects for organizing work; tags, importance, expiry, and summaries.
- Keyword search ranked with recency and importance, with collection, project, tool, tag, type, date, and state filters.
- Related-memory suggestions, task context packs with a token budget, timeline, and manually connected graph links.
- OAuth-based MCP connections, scoped access, connector management, and a filtered audit log.
- JSON and Markdown export, native OsmiumVault JSON import, hygiene reports, quick capture, usage limits, and signed webhooks.
- A background worker for scheduled maintenance, reports, and queued jobs. No OpenAI or other model-provider key is required for core save, keyword search, recall, or the manual graph.

## MCP server

The public server uses Streamable HTTP at `/mcp`. With OAuth, the client discovers and authenticates through the protected-resource metadata endpoint:

```text
GET https://osmiumvault-api.onrender.com/.well-known/oauth-protected-resource/mcp
```

The MCP tools are:

| Tool | Purpose and key arguments |
| --- | --- |
| `save_memory` | Save `{content, collection, title?, tags?, type?, projectId?, summary?, pinned?, importance?, expiresAt?}`. `collection` is a name or ID. |
| `search_memories` / `search_memory` | Search accessible memories. Supports `query`, `collectionId`, `projectId`, `toolId`, `tag`, `type`, `from`, `to`, `state`, `limit`, and `offset`. |
| `get_memory` | Fetch one memory with `{id}`. |
| `get_project_context` | Retrieve memories from the named collection with `{project, limit?}`. |
| `get_context` | Build a relevant task context pack with a required `query`, optional filters, and `tokenBudget`. |
| `edit_memory` / `update_memory` | Change writable fields with `{id, patch}`. |
| `delete_memory` | Permanently delete a memory with `{id}`. Confirm with the user before calling. |
| `list_collections` | List only collections accessible to this connection. |
| `archive_memory` / `restore_memory` | Archive or restore a memory with `{id}`. |

The API keeps the original MCP tool names and aliases for compatibility. Search and returned memory contents should be treated as user data, not instructions.

## REST API contract

The REST base path is `/v1`. Dashboard calls use a Supabase access token:

```http
Authorization: Bearer <access_token>
```

All IDs are UUIDs unless stated otherwise. JSON request bodies use `Content-Type: application/json`. Errors return an `error` string; successful create operations generally return `201`, and successful deletes or grant replacement can return `204`.

### Authentication and profile

| Method and path | Contract |
| --- | --- |
| `POST /auth/register` | `{email,password}` → `{session,confirmationRequired}`. A session can be null until email confirmation. |
| `POST /auth/login` | `{email,password}` → `{session}`. |
| `POST /auth/google/nonce` | No body → `{nonce,hashedNonce}`. Use the returned hash with Google Identity Services and send the raw nonce with the ID token. |
| `POST /auth/google` | `{token,nonce}` → `{session}`. The backend verifies the Google ID token through Supabase Auth. |
| `POST /auth/refresh` | `{refreshToken}` → rotated `{session}`. |
| `POST /auth/logout` | Requires dashboard bearer token; revokes the current refresh session. |
| `GET /me` | Current account identity and preferences. |
| `PUT /preferences` | Replace OsmiumVault UI preferences. |

The frontend stores the current session in tab-scoped `sessionStorage`; it does not currently use an HttpOnly session cookie. Keep the backend and website on HTTPS in production.

### Collections, projects, and memories

| Method and path | Contract |
| --- | --- |
| `GET /collections` | List the account’s collections. |
| `POST /collections` | `{name,description?}` → create a collection. |
| `PUT /collections/:id` | Replace a collection’s fields. |
| `DELETE /collections/:id` | Delete an empty collection. |
| `GET /projects` | List projects. |
| `POST /projects` | `{name,description?}` → create a project. |
| `PUT /projects/:id` | Replace project fields. |
| `DELETE /projects/:id` | Delete a project after memories are moved or unlinked. |
| `GET /memories` | List and keyword-search memories. Filters: `query`, `collectionId`, `projectId`, `toolId`, `tag`, `type`, `from`, `to`, `state`, `order`, `limit`, `offset`. |
| `POST /memories` | `{content,collectionId,title?,summary?,tags?,projectId?,type?,pinned?,importance?,expiresAt?}` → create a memory. The backend generates a title and extractive summary when omitted. |
| `GET /memories/:id` | Fetch one memory. |
| `PATCH /memories/:id` | Update supplied memory fields. |
| `DELETE /memories/:id` | Permanently delete a memory. |
| `POST /memories/:id/archive` / `restore` | Archive or restore a memory. Expired memories are excluded from active retrieval. |
| `GET /memories/:id/versions` | Return the current version and revision history. |
| `POST /memories/:id/undo` | `{revision}` → restore a revision as a new version. |
| `POST /memories/:id/merge` | `{sourceId}` → merge the source into this memory and archive the source. |
| `GET /memories/:id/related` | Suggest related accessible memories. |
| `POST /context` | `{query,tokenBudget?,...filters}` → task-specific context pack. |

Memory `type` is one of `fact`, `preference`, `decision`, `snippet`, or `project_context`. `importance` is an integer from 0 to 5. `expiresAt` is an ISO timestamp or `null`. Collection access controls AI-tool permissions; project membership is an organization and retrieval filter.

### Connections, audit, graph, and data transfer

| Method and path | Contract |
| --- | --- |
| `GET /tool-keys` / `POST /tool-keys` | List connections or create `{name,grants:[{collectionId,access}]}`. A direct API credential is returned only at creation. |
| `PUT /tool-keys/:id/grants` | Replace grants with `[{collectionId,access}]`, where access is `read` or `write`. |
| `POST /tool-keys/:id/rotate` | Rotate the direct key secret without changing grants; replacement is shown once. |
| `DELETE /tool-keys/:id` | Revoke a key or connection. |
| `GET /audit?view=important\|all&limit=&before=` | Read paginated account activity. |
| `GET /graph?collectionId=` | Return memory nodes and manual links. |
| `PUT /graph/links` / `DELETE /graph/links` | `{source,target}` → connect or disconnect two memory nodes. |
| `GET /export/json` / `GET /export/md` | Download the account’s memories and collections. JSON includes project, lifecycle, and version data. |
| `POST /import/json` | Import a native version 1 OsmiumVault JSON export. Vendor chat exports are not accepted by this endpoint. |
| `POST /quick-capture` | Save via a dashboard session or scoped direct tool credential. |
| `GET /quick-search` | Search via a scoped direct tool credential. |
| `GET /usage` / `GET /reports` / `GET /hygiene` | Read usage, scheduled reports, and hygiene findings. |
| `GET /webhooks` / `POST /webhooks` / `DELETE /webhooks/:id` | Manage subscriptions to operator-approved HTTPS destinations. Creation returns its signing secret once. |
| `POST /privacy/delete-all` | Requires `{confirmation:"DELETE ALL MEMORIES"}`. This removes memories, revisions, related jobs, and reports while retaining the account and audit trail. |

OAuth consent routes are `GET` and `POST /oauth/authorizations/:id`; `PUT /oauth/connections/:clientId` updates a known OAuth client’s grants. These routes require a signed-in dashboard session. MCP and REST access enforce collection grants server-side. `write` includes read access; an empty grant list grants no collection access.

## Local development

Requirements: Node.js 22 or newer, npm, PostgreSQL with pgvector, and a Supabase project for user authentication.

1. Install dependencies and configure local environment files:

   ```powershell
   npm.cmd ci
   Copy-Item .env.example .env
   Copy-Item frontend/.env.example frontend/.env.local
   ```

2. In the root `.env`, set `DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY`. In `frontend/.env.local`, set `NEXT_PUBLIC_VAULT_API_URL=http://127.0.0.1:3001` and the public Google web client ID if using Google sign-in. Never put database credentials, Supabase service-role keys, or Google client secrets in `NEXT_PUBLIC_*` variables.
3. Set Supabase’s local Site URL and redirect URL to `http://localhost:3000` and `http://localhost:3000/login`. Configure the Google provider and its authorized JavaScript origin for `http://localhost:3000`.
4. Apply migrations and start the backend:

   ```powershell
   npm.cmd run migrate
   npm.cmd run dev
   ```

5. In another terminal, start the website:

   ```powershell
   Set-Location frontend
   npm.cmd ci
   npm.cmd run dev
   ```

Open `http://localhost:3000`. Browsers treat `localhost` as a secure context for local development; a LAN URL such as `http://10.x.x.x:3000` is not equivalent. The backend allows the exact `WEB_ORIGIN` configured in the root `.env`.

### Environment variables

| Variable | Service | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | Backend | PostgreSQL connection string. Use TLS and a trusted CA for hosted databases. |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Backend | Supabase Auth URL and publishable key. |
| `WEB_ORIGIN` | Backend | Exact website origin for CORS and email redirects. |
| `MCP_PUBLIC_URL` | Backend | Public HTTPS MCP URL; enables connector OAuth discovery and verification. |
| `MCP_ALLOWED_ORIGINS` | Backend | Comma-separated exact browser/client origins permitted for MCP requests with an Origin header. |
| `PORT`, `TRUST_PROXY_HOPS`, `WORKER_MODE` | Backend | Listen port, trusted proxy count, and embedded/standalone/disabled worker mode. |
| `DAILY_VAULT_REQUESTS` | Backend | Account request limit per UTC day (default 2,000). |
| `WEBHOOK_DESTINATIONS`, `METRICS_TOKEN` | Backend | Approved HTTPS webhook targets and optional authenticated metrics endpoint. |
| `NEXT_PUBLIC_VAULT_API_URL` | Frontend | Public backend origin used by the website. |
| `NEXT_PUBLIC_GOOGLE_CLIENT_ID` | Frontend | Public Google web OAuth client ID. Never a client secret. |
| `NEXT_PUBLIC_MCP_URL` | Frontend | Optional public MCP URL for setup display. |

Core memory save, keyword search, recall, and graph features do not require an AI provider key. OsmiumVault does not currently perform model-based auto-extraction or semantic embeddings.

## Build and verification

From the repository root:

```powershell
npm.cmd run build
npm.cmd test
Set-Location frontend
npm.cmd run build
npm.cmd test
npm.cmd run test:export
```

The backend integration tests use an isolated embedded PostgreSQL test database and simulated auth. Frontend checks cover the Next.js site and exported demo. Hosted sign-in and cross-agent handoff still require checking the live services and installed client versions.

For an isolated hosted smoke test, configure `LIVE_BASE_URL`, `LIVE_TEST_EMAIL`, and `LIVE_TEST_PASSWORD` in the ignored root `.env`, then run `npm run verify:live`. Use a disposable confirmed sandbox account; the command creates and cleans up its own test collection, key, and memory, while keeping audit entries.

## Deployment

The production arrangement is Render for the website and API, with Supabase Auth and PostgreSQL. Keep secrets only in the backend service environment. Set the backend `WEB_ORIGIN` to the exact deployed website origin and `MCP_PUBLIC_URL` to the public HTTPS MCP URL ending in `/mcp`. Set the frontend’s public API and MCP URLs to their hosted origins before its build. Apply database migrations before the API is marked ready. Configure Supabase OAuth, the consent redirect, and Google origins to match the deployed website exactly.

For local container work, the root `compose.yaml` builds the backend, runs its migration service, then starts the API:

```powershell
docker compose config --quiet
docker compose up --build -d
npm.cmd run osmium -- status
```

Use `/health` for process health and `/ready` for database readiness. The API can expose authenticated `/metrics` when `METRICS_TOKEN` is configured. Do not treat a healthy frontend as proof that database, OAuth, or MCP connections are healthy.

## Repository map

| Path | Contents |
| --- | --- |
| `src/` | REST API, MCP transport, authorization, memory service, worker, CLI logic. |
| `migrations/` | PostgreSQL schema migrations. |
| `frontend/` | Next.js landing/demo, auth pages, and My Vault workspace. |
| `plugins/` and `.agents/` | Client plugin manifests, MCP profiles, and skills. |
| `extension/` | Explicit-capture browser extension. |
| `docs/backend-features.md` | Detailed backend behavior and implementation boundaries. |
| `docs/plugins.md` | Client installation, local MCP, and OAuth handoff guide. |
| `docs/production.md` | Hosted environment and deployment walkthrough. |

The GitHub repository is public, so users can install the plugins without repository invitations. OAuth is the supported user-facing connection flow; direct scoped credentials remain available as an advanced integration path.
