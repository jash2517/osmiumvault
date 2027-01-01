# Local development and verification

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

