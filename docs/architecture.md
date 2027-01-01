# Product and architecture

## Overview

OsmiumVault keeps project decisions, preferences, and useful context in one user-controlled vault. Claude, GPT, Codex, Antigravity, and other supported MCP clients connect to the same backend, subject to the collections the user approves. The website provides account access and memory management; it is not a separate memory store.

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

