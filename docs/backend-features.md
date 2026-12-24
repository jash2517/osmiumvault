# OsmiumVault backend features

## Memory lifecycle

- `POST /v1/memories` requires `content` and `collectionId`. Omit `title` and `summary` to generate a first-line title and an extractive summary. Optional fields include `projectId`, `type`, `pinned`, `importance` from 0 to 5, `expiresAt`, and `tags`.
- Types are `fact`, `preference`, `decision`, `snippet`, and `project_context`. Existing rows default to facts. The migration creates a project for each existing collection and assigns its memories to that project. New projects are independent of collections. Collections continue to control connector access.
- Use `GET/POST /v1/projects` and `PUT/DELETE /v1/projects/:id`. Move or unlink memories before deleting a project.
- Use `POST /v1/memories/:id/archive` or `/restore`. Expired entries are excluded from active retrieval at their expiry timestamp. The scheduled hygiene job records their archive state. Restoring a past-due memory clears its expired date.
- `GET /v1/memories/:id/versions` returns the current revision and up to 100 prior snapshots. `POST /v1/memories/:id/undo` takes `{"revision":1}` and records a new revision on restore.
- `POST /v1/memories/:id/merge` takes `{"sourceId":"..."}`. The target retains its identity, merges content and tags, and inherits the higher importance and pin state. The source is archived. Both must be active and have the same collection and project. Review versions and restore the source if you need to reverse a merge.
- `GET /v1/conflicts` provides a review queue. It flags comparable decision statements and same-title, different-content records in the same collection and project. Findings are candidates for review. Use `PATCH /v1/conflicts/:id` with `{"status":"dismissed"}` or `{"status":"resolved"}`. These check patterns and do not infer contradictions across arbitrary prose.
- The JSON export includes projects, archived content, lifecycle metadata and revision snapshots. JSON import restores current memory records and their revision snapshots. Historical collection and project references are remapped to the destination account. A missing historical collection uses the restored memory's collection, and a missing historical project is cleared. Existing memories are skipped.

## Retrieval and audit

- `GET /v1/memories` accepts `query`, `collectionId`, `projectId`, `toolId`, `tag`, `type`, `from`, `to`, `state`, `limit`, and `offset`. Date filters use creation time. The default state is active. Tool-originated saves keep their connection ID. Dashboard saves have no tool ID.
- Hybrid ranking combines Postgres text rank, vector distance, recency and importance. Pinned records lead the unfiltered feed and receive a search ranking boost. Search has a short in-process cache partitioned by account, credential and filters, with a database-backed version invalidated on memory, project, collection and grant changes. Cache hits are audited.
- `GET /v1/memories/:id/related` ranks accessible active records with shared tags or projects. Graph links are manually managed. Use GET /v1/graph with an optional collectionId to fetch memory nodes and links. Send PUT or DELETE /v1/graph/links with a dashboard bearer token and { source, target } memory IDs. Both endpoints must belong to the account. Links are undirected and the graph works with AI disabled.
- `POST /v1/context` and MCP `get_context` accept the search filters, a required `query`, and a `tokenBudget`. The builder fits ranked entries using a conservative UTF-8 byte estimate and falls back to summaries. The budget applies to the entries, with a response envelope added around them.
- MCP supports the original tool names plus `search_memory`, `update_memory`, `get_context`, `list_collections`, `archive_memory`, and `restore_memory`. MCP credentials can only discover active entries and granted collections. They can explicitly restore an archived memory if they have write permission.
- Audit records cover vault retrieval and mutation paths, including cache hits, a tool's returned memory IDs, authenticated tool-handler failures and background maintenance. It does not store auth tokens, raw request bodies, or unauthenticated attempts.
- `POST /v1/tool-keys/:id/rotate` replaces a key's secret without changing its grants. The replacement is returned once. `POST /v1/privacy/delete-all` requires `{"confirmation":"DELETE ALL MEMORIES"}` and clears memory rows, revisions, conflicts, related jobs, queued drafts, and reports. The account, collections, projects, keys, subscriptions and audit trail remain available.

## Capture and worker

- `POST /v1/quick-capture` accepts a dashboard token or a scoped tool key. It uses the same save rules. `GET /v1/quick-search` accepts tool keys.
- `POST /v1/capture/queue` takes `{collectionId,chat,requestId}`. This starts extraction into an inbox. Repeating the same request ID and transcript returns the existing job. `GET /v1/capture/inbox` lists pending drafts. Approve or dismiss with `POST /v1/capture/inbox/:id` and `{"decision":"accept"}` or `{"decision":"dismiss"}`. Extraction suggests tags and a category. Approval writes the memory atomically.
- In **My Vault → Review inbox**, choose a collection and paste a conversation to extract suggestions. The status panel uses `GET /v1/capture/jobs` to show recent extraction jobs and their draft counts. The API returns status metadata without the source transcript. Approved suggestions appear in Memories, and dismissed suggestions stay out of the vault. Imported drafts are also visible here.
- For a live check, configure BYOK_MASTER_KEY as described in the README and connect a funded personal key in the smoke account’s Review inbox. Use a synthetic transcript. The optional `LIVE_VERIFY_EMBEDDING=1` mode of `npm run verify:live` waits for a persisted embedding, then checks a keyword query and a paraphrase that cannot match Postgres full-text search. Configure the smoke account and database settings described in the root README.
- `POST /v1/import/chatgpt`, `/v1/import/claude`, and `/v1/import/gemini` accept `{collectionId,requestId,exportData}`. Unpack the archive locally and pass extracted JSON. Supported shapes include ChatGPT conversation mappings with a current branch, Claude `chat_messages`, and Gemini JSON activity rows or text conversation entries. Imports queue drafts for review. They omit attachments and hidden or non-text messages. Upload vendor ZIP bytes directly with `Content-Type: application/zip` or Gemini My Activity HTML with `Content-Type: text/html`. For file uploads, supply `collectionId` and `requestId` as query parameters. ZIP processing stays in memory and limits the upload to 16 MiB, expanded contents to 32 MiB, and the archive to 1,000 entries. Archive text attachments in attachment/upload folders or linked from Gemini HTML are queued for review when they are UTF-8 TXT, Markdown, CSV, or LOG files up to 256 KiB. The response lists included and skipped attachments. Images, PDFs and other binary attachments are skipped. Share only exports you intend to send for extraction. [ChatGPT exports](https://help.openai.com/en/articles/7260999-exporting-your-chatgpt-history-and-data) · [Claude exports](https://support.claude.com/en/articles/9450526-export-your-claude-data) · [Gemini activity export discussion](https://support.google.com/gemini/thread/445018799)
- `WORKER_MODE=embedded` starts the worker alongside the API. For a separate worker, set `WORKER_MODE=disabled` on the API and run `npm start` with `WORKER_MODE=standalone` and the same database and provider configuration on the worker. The worker claims jobs using timed leases, retries up to five attempts, and clears raw transcript payloads on terminal completion or failure.
- Embedding jobs run after memory writes. If embeddings were enabled later or a provider was unavailable, use `POST /v1/embeddings/backfill`. Keyword search remains available while embeddings are pending. Entity extraction uses heuristics for names and technical identifiers.
- Exact duplicate, conflict-candidate, and stale checks scan all active memories in scope. Result counts are capped. Semantic duplicate suggestions compare a bounded number of recent embedded memories against the full scoped collection. The worker generates daily hygiene and weekly activity reports, available through `GET /v1/reports`. Weekly digests are stored in-app. No email provider is required.

## CLI, extension, and connectors

Set `OSMIUM_URL` to the backend base URL, `OSMIUM_TOOL_KEY` to a disposable credential, and `OSMIUM_COLLECTION_ID` to the writable collection ID for saves. From the repo:

```powershell
npm.cmd run osmium -- save "We use PostgreSQL for storage"
npm.cmd run osmium -- search "storage"
npm.cmd run osmium -- config cursor
```

The package exposes an `osmium` binary when installed. `save --file <path>` accepts local text. The config command outputs placeholders or an environment reference and never prints the stored credential.

| Client | Configure and verify |
| --- | --- |
| Claude Code | Generate `config claude-code` for a private local config, or register a Streamable HTTP server with an Authorization header. Run `claude mcp list`, then call `list_collections` and `search_memory`. [Claude Code MCP](https://code.claude.com/docs/en/mcp) |
| Cursor | Use `config cursor` in the local user MCP configuration. Start Cursor with `OSMIUM_TOOL_KEY` in its environment. Confirm the connector loads, then search a sandbox collection. [Cursor MCP](https://cursor.com/guides/coding-agent-mcp) |
| Gemini CLI | Use `config gemini-cli` in a private user settings file. Uses `httpUrl`. List the server and ask Gemini to find a known sandbox memory. [Gemini CLI configuration](https://github.com/google-gemini/gemini-cli/blob/main/docs/reference/configuration.md) |
| Antigravity | Use `config antigravity` in the private MCP config. Uses `serverUrl`. Check that tools appear in the MCP panel and call a scoped read in a sandbox. [Antigravity MCP](https://antigravity.google/docs/mcp/) |
| Claude web | Add the deployed URL as an OAuth remote connector, complete consent, and test retrieval with a narrowly scoped collection. [Claude custom connectors](https://support.claude.com/en/articles/11175166-get-started-with-custom-connectors-using-remote-mcp) |
| ChatGPT | Add the deployed endpoint in the custom MCP setup, enter OAuth details as required, and test discovery, consent, refresh and revocation. [ChatGPT custom MCP](https://help.openai.com/en/articles/12584461-connecting-custom-mcp-servers-in-chatgpt) |

Use npm run osmium -- status with OSMIUM_URL to check readiness without a tool credential.

Use a different key or OAuth connection for each client so its audit events and revocation are independent. In My Vault, open **Connected tools** for the client-specific configuration and to issue a scoped key. For Claude Code, merge the shown entry into the project's `.mcp.json`, set `OSMIUM_TOOL_KEY` in the launching terminal, and approve the project MCP server when Claude Code prompts. Run `claude mcp list` from that project to check the connection. Use a sandbox collection when asking Claude Code to call `list_collections` or `search_memory`.

### Claude Desktop to Antigravity handoff

1. In My Vault, create or select a shared test collection and a separate private test collection. Save a synthetic marker in the private collection. Create one key for Claude Desktop with **Read and write** on Shared, and a separate Antigravity key with **Read only** on Shared. Leave Private ungranted on both.
2. In **Connected tools → Claude Desktop**, copy the JSON profile. Open **Claude Desktop → Settings → Developer → Edit Config** and merge the `osmiumvault` entry into the existing `mcpServers` object. Set the absolute bridge script path, use your installed Node executable, and replace the placeholder with only the Desktop key. Keep this configuration private. Fully quit and reopen Claude Desktop. [Claude Desktop local MCP setup](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop)
3. In **Connected tools → Antigravity**, copy its separate HTTP profile. In the Antigravity MCP panel, open the private config, merge the entry, and replace its placeholder with only the Antigravity key. Reload MCP. [Antigravity MCP setup](https://antigravity.google/docs/mcp/)
4. Ask Claude Desktop to call `list_collections` and then `save_memory` in Shared with title **Phase 6 handoff marker** and text **The glass observatory opens at dawn.** Ask Antigravity to call `list_collections` and `search_memory` for **glass observatory**. Compare the record ID and text with the save result.
5. Confirm that each tool lists Shared only and neither can find the private marker. Ask Antigravity to attempt a synthetic save in Shared and confirm the tool reports that the write was denied. In My Vault, find the handoff record and check the audit log for the Desktop save and Antigravity search against that record ID.

### Hosted OAuth setup

1. Set `MCP_PUBLIC_URL` on the backend and `NEXT_PUBLIC_MCP_URL` on the frontend to the same public HTTPS URL ending in `/mcp`. Rebuild the frontend after changing the public variable.
2. In Supabase Auth, enable the OAuth server and set the Site URL to the deployed frontend origin and the Authorization Path to `/oauth/consent`. Keep the deployed `/login` URL in Redirect URLs for email signup. Register each connector or configure dynamic registration where supported. [Supabase OAuth setup](https://supabase.com/docs/guides/auth/oauth-server/getting-started)
3. Apply [the OAuth hook](../ops/supabase-oauth-hook.sql), set the endpoint in `osmiumvault.oauth_settings`, and enable the custom access token hook as described in the [backend setup](../README.md). Keep connector grants narrow.
4. Add the public endpoint in the hosted client. When My Vault opens, sign in, check the connector name, and select collection access before approving. Denying returns the user to the connector without granting access.

For the extension, open Chrome's extensions page, enable Developer mode, and load the `extension/` directory unpacked. Enter the backend URL, a dedicated scoped key, and a collection ID. Highlight text in ChatGPT, Claude, or Gemini, choose **Use selected text**, review it, and click **Save memory**. The popup can also accept pasted text. It asks for permission for the selected backend when you save. [Load a local Chrome extension](https://developer.chrome.com/docs/extensions/get-started/tutorial/hello-world)

## Operating the service

The free tier enforces an account-wide authenticated daily request limit, default 2,000 per UTC day, configured with `DAILY_VAULT_REQUESTS`. `GET /v1/usage` reports usage. Existing per-IP limits also apply. Billing integration is outside this policy.

Configure exact approved HTTPS webhook URLs with `WEBHOOK_DESTINATIONS`. Manage subscriptions with `GET/POST /v1/webhooks` and `DELETE /v1/webhooks/:id`. Creation returns a signing secret once. Webhooks send metadata and IDs with retries and stable event IDs. To verify a delivery, compute HMAC-SHA256 over the timestamp, a period, and the raw body using the returned secret as UTF-8, then compare it with `Osmium-Signature`. Reject stale timestamps and deduplicate `Osmium-Event-Id`. Redirects are rejected and subscriptions cannot name arbitrary destinations.

Public `/health` and `/ready` report process health and database readiness. Set `METRICS_TOKEN` to enable authenticated `/metrics` with job counts and degraded status. Request failures include a request ID, and worker failures include a job ID and attempt count. With `LIVE_BASE_URL` and `METRICS_TOKEN` configured, `npm run monitor` exits nonzero for readiness failures, failed jobs, or overdue jobs. Run it from your external monitor for production paging.

## Optional content encryption design

An opt-in private collection could encrypt title, summary, content, and version snapshots in the backend using a managed KMS and authenticated envelope encryption. Store a key version with each record and restrict decryption to authorized backend operations. Review migrations and backups before moving an existing collection into encrypted mode.

- **Keyword search** would be available for data deliberately kept as searchable metadata. Full-body Postgres indexing requires readable text. An optional trusted-backend scan could decrypt and filter a bounded set of authorized candidates.
- **Semantic search** would be disabled by default for protected content. An explicit opt-in could generate and store vectors as separate derived data. That grants vector readers a different form of sensitive access, and an external embedding service would receive plaintext if selected.
- **Export and restore** would offer a clearly marked plaintext JSON/Markdown export after reauthentication. A separate encrypted backup would preserve confidentiality and require authorized key access to restore.

This design awaits a decision on searchable metadata, encrypted backup, and external-provider access before implementation.

## My Vault preferences and local checks

Signed-in users read preferences through GET /v1/me and replace them with PUT /v1/preferences. The API stores the following defaults under the Supabase user metadata field `osmiumvault`.

```json
{
  "defaultType": "fact",
  "defaultCollection": null,
  "density": "comfortable",
  "staleDays": 90,
  "onboardingDone": false
}
```

Density can also be `compact`. Stale days range from 1 to 3650. A non-null default collection must belong to the account. These settings only affect presentation and input defaults. Collection permissions are checked independently.

After building the frontend, run the following from the repository root with Playwright Chromium installed. Set CHROME_PATH if using a custom Chromium executable. The two suites use isolated data and simulated identity and AI services. They skip plugin checks.

```powershell
$env:WORKSPACE_ONLY = '1'
node --import tsx test/website-auth.mjs
$env:WORKSPACE_ONLY = 'core'
node --import tsx test/website-auth.mjs
Remove-Item Env:WORKSPACE_ONLY
```
