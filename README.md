# OsmiumVault backend

OsmiumVault keeps project decisions, preferences, and other durable memories in one private vault. The REST API and the remote MCP endpoint run in a single Node service, share the same authorization and memory logic, and use one Postgres database. The Next.js workspace uses the REST contract below. See [backend features](docs/backend-features.md) for lifecycle APIs, worker setup, connectors, the CLI, and the encryption design.

## Install the OsmiumVault plugin

You need GitHub read access to `jash2517/osmiumvault` and a running local OsmiumVault backend at `http://127.0.0.1:3001`. In **My Vault → Connected tools**, create a separate tool key for each client. Grant **Read and write** for saving memories or **Read only** for recall.

### Claude Code

Run these commands in Claude Code chat.

```text
/plugin marketplace add jash2517/osmiumvault
/plugin install osmiumvault@osmiumvault-tools
/plugin configure osmiumvault@osmiumvault-tools
/reload-plugins
```

Paste the Claude Code tool key when prompted.

### Codex CLI

Run these commands in your terminal.

```bash
codex plugin marketplace add https://github.com/jash2517/osmiumvault.git
codex plugin add osmiumvault@osmiumvault-tools
```

Set `OSMIUM_CODEX_KEY` privately in the environment that launches Codex, then start a fresh Codex session.

### Antigravity CLI

```bash
agy plugin install https://github.com/jash2517/osmiumvault
```

Open `/plugin` in Antigravity chat, select **OsmiumVault**, turn it on, and paste its scoped key.

### Other MCP clients

Claude Desktop, Cursor, Gemini CLI, ChatGPT, and other MCP clients use their own connector setup. Open **My Vault → Connected tools** for copy-paste configurations. Hosted connectors need a reachable HTTPS backend. See the [plugin and handoff guide](docs/plugins.md) and the [client setup matrix](docs/backend-features.md#cli-extension-and-connectors).

## Run locally

1. Install Node.js 22 or newer. Run `npm ci`.
2. Create a Postgres database with pgvector available. For Supabase, use the direct connection or session pooler from **Connect**. Copy `.env.example` to `.env` and fill in `DATABASE_URL`, `SUPABASE_URL`, and `SUPABASE_PUBLISHABLE_KEY`. Use TLS for hosted database connections. The API uses the private `osmiumvault` schema through its Postgres connection. Keep that schema out of the Supabase Data API's exposed schemas.
3. Run `npm run migrate`, then `npm run dev`. The backend listens on port 3001 by default. `GET /health` checks the process, and `GET /ready` checks the database schema.
4. Leave email confirmation enabled in Supabase for production. Registration returns a session only when the provider issues one. Enable the Google provider and configure its client ID before using the Google token-exchange route.
5. Run `npm run build` and `npm test` locally. The integration test runs against embedded Postgres with pgvector, an injected auth verifier, and a deterministic embedding provider.

For hosting, run migrations once with a database account allowed to create schemas and enable pgvector. Build with `npm ci && npm run build` and start with `npm start`. Keep credentials in the backend environment and serve both interfaces over HTTPS. Set `WEB_ORIGIN` to your frontend origin when the website is ready. MCP clients that send an Origin header require an exact match in `MCP_ALLOWED_ORIGINS`. The rate limit is per server instance and uses the client IP. Configure trusted proxy hops to match the deployment topology.

## REST contract

Base URL `/v1`. After login, send `Authorization: Bearer <access_token>`. Sessions come from Supabase. Keep refresh tokens in an HttpOnly session cookie when implementing the website. Logout revokes the refresh token for the current session. An already issued access JWT expires on the configured Supabase JWT schedule.

| Method and path | Request or result |
| --- | --- |
| POST /auth/register | `{email,password}` → `{session,confirmationRequired}` |
| POST /auth/login | `{email,password}` → `{session}` |
| POST /auth/google | `{token,nonce}` → `{session}`. The frontend supplies a Google ID token and its raw nonce. |
| POST /auth/refresh | `{refreshToken}` → rotated `{session}` |
| POST /auth/logout | Revoke the current session's refresh token |
| GET /me | Current account ID and email |
| GET, POST /collections | List collections or create with `{name,description?}` |
| PUT, DELETE /collections/:id | Replace collection fields or delete an empty collection |
| GET /memories | Recent memories by default. Optional `query`, `collectionId`, `limit` and `offset` |
| POST /memories | Create with `{title,content,tags?,collectionId}` |
| GET, PATCH, DELETE /memories/:id | Read, update supplied fields, or permanently delete a memory |
| GET, POST /tool-keys | List tool keys or create with `{name,grants:[{collectionId,access}]}`. Creation returns the bearer token once. |
| PUT /tool-keys/:id/grants | Replace all grants with an array of `{collectionId,access}` |
| DELETE /tool-keys/:id | Revoke the key |
| GET /audit | Recent account activity. Page with `limit` and `before` set to the previous page's last audit ID. |
| GET /export/json or /export/md | Download the account's memories and collections |
| POST /import/json | Restore a version 1 JSON export as the request body |
| POST /capture/preview | Extract reviewable suggestions from `{chat}` |
| GET /graph | Return memory nodes and manual links |
| GET /hygiene | Report duplicates, possible conflicts, and stale memories |

Grant access takes `read` or `write`. Write includes read. An empty grant list denies access to every collection. Moving a memory with a tool key requires write access to both collections. A collection with memories must be emptied before it can be deleted.

## Connect an MCP client

Log in through REST, create a collection, then create a tool key with a grant to that collection. Use the returned token on requests to `/mcp`. The server uses stateless Streamable HTTP. For a Claude Code shell session, load the returned key into `OSMIUM_TOOL_KEY` before adding the server.

```powershell
claude mcp add --transport http osmiumvault http://localhost:3001/mcp --header "Authorization: Bearer $env:OSMIUM_TOOL_KEY"
```

Set up HTTPS before using a remote server. Clients that require connector OAuth use the authorization flow below.

| Tool | Arguments |
| --- | --- |
| save_memory | `{title,content,tags?,collection}`, where collection is a name or ID |
| search_memories | `{query?,collectionId?,limit?,offset?}` |
| get_memory | `{id}` |
| edit_memory | `{id,patch}` |
| delete_memory | `{id}` |
| get_project_context | `{project,limit?}`, where project is the exact collection name, case-insensitive |

The audit log records successful memory operations with the affected or returned memory IDs. Rejected calls that reach an authenticated MCP tool handler are recorded without input or memory IDs. Stored key records contain a digest of the random token. The sensitive-data guard rejects recognized credential and ID patterns before saves, including credential-shaped strings in titles and tags.

## Semantic search

Keyword search and MCP save/recall work without OpenAI. For optional AI, run migrations and set `BYOK_MASTER_KEY` in the backend secret store to 32 random bytes encoded as 64 hex characters. Generate once with Node's crypto.randomBytes(32).toString("hex"). Keep the same secret on the API and all workers, back it up separately and never expose it to the frontend. Losing it requires users to reconnect. The server ignores OPENAI_API_KEY.

In **My Vault → Review inbox**, enter your own OpenAI API key over HTTPS or localhost. Enabling permits billing for extraction, new or edited memory embeddings and search queries including connected tool activity. Use **Embed existing memories** for a separate opt-in backfill. Removing a key stops future requests and leaves saved vectors and drafts intact. In-flight requests can finish. Revoking the actual credential is done at OpenAI. Credit or permission errors pause AI for that account. Re-enter a working key, resubmit failed chats and backfill skipped records. Keyword search stays available.

## Import, chat capture, and memory review

- **JSON import** accepts a version 1 export up to 16 MiB, 1,000 collections, and 10,000 memories. It matches collections by name, keeps existing content, preserves imported timestamps, and skips previously restored source IDs. Validation and sensitive-data checks run before the transaction. Imported memories are immediately keyword-searchable. The worker generates embeddings when configured. Markdown remains a human-readable export format.
- **Chat capture** requires an enabled account key. An explicit preview request sends the pasted text to OpenAI Responses with storage disabled. The guard checks the transcript before the request and checks suggestions before returning them. The response contains suggested titles, contents, and tags. Save selected entries through `POST /v1/memories`.
- **Graph and hygiene** accept optional `collectionId` and `limit` (default 100, max 200). Graph uses the requested window of recent memories. Hygiene scans all active memories in scope for exact duplicates, stale entries, and conflict candidates. Semantic duplicate suggestions use a bounded set of recent seeds. Graph links are weighted by shared tags and extracted entity names. Hygiene groups identical normalized content within a collection, flags different contents with the same normalized title as possible conflicts, and lists stale entries using `staleDays` (default 90). Findings are review suggestions. The APIs leave stored memories intact.

## Connector OAuth

OsmiumVault uses Supabase OAuth 2.1 for PKCE, authorization codes, and refresh tokens. The backend verifies the token with Supabase, checks the issuer and exact MCP audience, and applies the same per-collection permissions as an API key. A connector token receives no dashboard access. Both connector types appear in `GET /v1/tool-keys` and use the existing permission and revocation routes.

1. Apply the backend migrations on the Supabase project's database. Set `MCP_PUBLIC_URL` to the exact public HTTPS endpoint, including `/mcp`. The backend publishes protected resource metadata at `/.well-known/oauth-protected-resource/mcp`. Enable the [Supabase OAuth 2.1 server](https://supabase.com/docs/guides/auth/oauth-server/getting-started), then register a supported vendor client or enable dynamic client registration as appropriate.
2. Apply [ops/supabase-oauth-hook.sql](ops/supabase-oauth-hook.sql) and record the same MCP URL in the SQL Editor. If the project already uses a Custom Access Token hook, merge the audience rule into the existing hook.

   ```sql
   INSERT INTO osmiumvault.oauth_settings (resource_url)
   VALUES ('https://your-backend.example/mcp')
   ON CONFLICT (singleton) DO UPDATE SET resource_url = EXCLUDED.resource_url;
   ```

3. Enable `public.osmiumvault_access_token` as the Supabase Custom Access Token hook. It adds the MCP audience only for users with a matching active connector grant. The MCP service also checks the live grant on every call.
4. Set the Supabase Site URL to the frontend origin and the authorization path to `/oauth/consent`. Add the site's `/login` URL to the redirect allowlist for email confirmation. The consent screen preserves the authorization request through login, shows the requesting connector, and sends the user to the provider-validated return URL after a decision. [Supabase OAuth flows](https://supabase.com/docs/guides/auth/oauth-server/oauth-flows)

| Method and path | Request or result |
| --- | --- |
| GET /v1/oauth/authorizations/:id | Pending consent details, or a redirect if Supabase already approved the request |
| POST /v1/oauth/authorizations/:id | `{decision:"deny"}` or `{decision:"approve",grants:[{collectionId,access}]}`. Returns Supabase's validated redirect URL. |
| PUT /v1/oauth/connections/:clientId | Set the vault grant for a known Supabase OAuth client with `{name,grants}`. Useful when Supabase already remembers an approval. |

## Live verification

The local integration suite uses embedded Postgres, real HTTP and the official MCP client SDK, with provider responses supplied by test fixtures. To verify the hosted services, configure `LIVE_BASE_URL`, `LIVE_TEST_EMAIL`, and `LIVE_TEST_PASSWORD` in the local ignored `.env`, then run `npm run verify:live` against a sandbox account. It checks email login, MCP write, REST read and audit, then revokes its key and deletes the sample memory and collection. It leaves the test's audit history. Set `LIVE_VERIFY_EMBEDDING=1` and supply the test backend's `DATABASE_URL` to check that a real embedding was persisted. The smoke command uses an API key for MCP. A separate vendor login with the consent screen verifies OAuth authorization, token exchange and refresh.

The Next.js website includes the public demo, signup, login, a private memory workspace, scoped keys, audit history, and connector consent. See [Phase 2 local setup](docs/phase-2-auth-setup.md) for Supabase and Google configuration. The workspace also includes graph, timeline, version history and export. See the [production walkthrough](docs/production.md). The capture extension has its own popup.

## Client plugins

[Installation and usage](docs/plugins.md). Run `npm run plugins:build` for local development. For hosting, run `npm run plugins:build -- https://YOUR-API/mcp`. Commit the generated manifests and skills alongside the application in the private jash2517/osmiumvault repository. Verify the endpoint before distributing it. Use individual scoped grants for each tool. The release needs a licensing decision and a published privacy policy before public directory submission.

On Windows set CLAUDE_BIN and AGY_BIN if needed, then run `pwsh -NoProfile -File scripts/test-plugins.ps1` from the project root. Copy the printed LIVE_PLUGIN_PROFILE path into the environment for the optional local sandbox smoke test. With the local API and site running, set LIVE_LOCAL_BROWSER=1, CHROME_PATH and the sandbox credentials described above. Run npm run verify:live. This validates installed manifests and uses SDK clients with disposable keys. Vendor chat inference and GitHub-hosted installs require separate checks.


## Run the backend locally with Docker

Docker Compose packages the API and embedded worker. It uses the PostgreSQL and Supabase Auth settings in the root `.env`. For local testing, point these settings at a sandbox Supabase project. The migration service uses the same database as the API and applies pending migrations before the API starts.

```powershell
docker compose config --quiet
docker compose up --build -d
$env:OSMIUM_URL = "http://127.0.0.1:3001"
npm.cmd run osmium -- status
```

If port 3001 is in use, set `OSMIUM_HOST_PORT` to another port before starting Compose and update the frontend's backend URL. Start the frontend separately from `frontend/` with `npm.cmd run dev`.
