# OsmiumVault production walkthrough

Use the public GitHub repository, a Render Web Service for the Node API, MCP and embedded worker, a Render Static Site for the Next.js export, and Supabase for Auth and PostgreSQL. No separate plugin publication is needed. The landing sandbox remains simulated. The signed-in /vault uses real records.

## 1. Prepare the repository on Windows

Open PowerShell in the project root. Use Node 24 and confirm both package-lock.json files are present. The project currently runs on Node 24.21.0. Keep the same supported Node major on both services. See [Render Node versions](https://render.com/docs/node-version).

Use the single public repository jash2517/osmiumvault. Run these commands only once if you do not already have a repository.

```powershell
git init -b main
git check-ignore .env frontend/.env.local debug.log
git add .gitignore .env.example package.json package-lock.json tsconfig.json README.md src migrations ops scripts test docs extension frontend .agents/plugins .claude-plugin .antigravity-plugin plugins skills assets mcp_config.json
git diff --cached --name-only
```

Review the list and staged changes locally. The three ignored files above should all be printed by check-ignore and none should appear in the staged list. Check for credentials, private exports, connector configuration and screenshots. Only example env files should be committed. Replace OWNER below.

```powershell
git commit -m "Prepare OsmiumVault for deployment"
git remote add origin https://github.com/OWNER/osmiumvault.git
git push -u origin main
```

## 2. Choose the database deliberately

For public signup, start a dedicated production Supabase project to isolate test users, tools and data. A new project starts empty. If retaining the current data instead, back up the database first. Stop the local worker or change local development to a separate database so local and hosted workers do not share the queue.

In Supabase open **Connect** and copy the PostgreSQL connection string for the selected project. Use Session pooler on port 5432 if the host needs IPv4. URL-encode special characters in the database password and use TLS with server certificate verification. Get the same project's URL and publishable key from the project settings. Keep credentials in service secrets. [Supabase connection options](https://supabase.com/docs/guides/database/connecting-to-postgres)

Run migrations once before the API starts. The current local project already has migrations 001–006. For a fresh database use a clean checkout with a backend .env pointing at that database and run:

```powershell
npm ci
npm run build
npm run migrate
```

Check the target before executing migrations. They use osmiumvault and vault_migrations. Leave Supabase's vault schema intact. Use a migration identity with the required schema and extension privileges. Make sure the runtime database identity has access to the new tables. Before applying 008_keyword_only.sql and 009_remove_byok.sql to an existing database, stop older API and worker processes. This migration removes stored embeddings and conflict findings while preserving memories and manual links. The BYOK removal migration then deletes stored provider credentials, extraction jobs, and unsaved drafts. Never expose application schemas via the Supabase Data API.

## 3. Create the backend

Open the [Render dashboard](https://dashboard.render.com/), choose New → Web Service and connect the public repository. Pick a region near Supabase. Keep Root Directory blank.

| Field | Value |
| --- | --- |
| Runtime | Node |
| Branch | main |
| Build command | npm ci --include=dev && npm run build |
| Start command | npm start |
| Health check path | /ready |
| Instance | Always-on instance for continuous worker processing |

Render supplies PORT. The API starts its embedded worker with the same command. Free instances sleep after idle periods, delaying jobs. Review costs before creating a paid service. [Web services](https://render.com/docs/web-services) · [Free limits](https://render.com/docs/free)

Set the following under Environment. Replace placeholders with actual values.

| Backend variable | Value |
| --- | --- |
| NODE_VERSION | 24.21.0 or a tested patched Node 24 release |
| DATABASE_URL | Selected project's private PostgreSQL URI |
| SUPABASE_URL | https://PROJECT.supabase.co |
| SUPABASE_PUBLISHABLE_KEY | Same project's publishable key |
| WEB_ORIGIN | Exact HTTPS frontend origin without trailing slash. Use https://pending.invalid until step 5 if unknown |
| WORKER_MODE | embedded |
| TRUST_PROXY_HOPS | 1 only if there is exactly one trusted reverse proxy. Verify before opening registration |
| METRICS_TOKEN | Optional separate randomly generated secret of at least 32 characters |

Leave LIVE_TEST_EMAIL, LIVE_TEST_PASSWORD and all other LIVE_ settings out of the service. Never put backend secrets in frontend variables. Leave MCP_PUBLIC_URL unset until connector OAuth is configured. MCP_ALLOWED_ORIGINS is a comma-separated list of exact trusted client origins for clients that send Origin. Leave empty for native clients without Origin.

Deploy. Copy the web service URL as API. Check API/health and API/ready in the browser. Expect ok and ready respectively. A failing readiness check requires checking migrations, database permissions and connectivity before continuing.

## 4. Publish the frontend

Choose New → Static Site in Render and select the same repository. [Static sites](https://render.com/docs/static-sites) · [Root directories](https://render.com/docs/monorepo-support)

| Field | Value |
| --- | --- |
| Root Directory | frontend |
| Build command | npm ci --include=dev && npm run build |
| Publish Directory | out |
| NODE_VERSION | Same as backend |
| OSMIUM_HOSTED_BUILD | 1 |
| NEXT_PUBLIC_VAULT_API_URL | API origin only, for example https://osmium-api.onrender.com |
| NEXT_PUBLIC_GOOGLE_CLIENT_ID | Google web client ID ending in .apps.googleusercontent.com |
| NEXT_PUBLIC_MCP_URL | Leave unset for API-key-only setup. Set to API/mcp after step 6 |

The public variables are baked into the build. Redeploy after changing them. Publish out only. Never upload the repository root or use the offline demo as the application. Copy the final static URL as SITE. Open /login, /signup, /vault and /oauth/consent directly and refresh. If any path returns a hosting 404, add an exact [Render rewrite](https://render.com/docs/redirects-rewrites) from that path to its .html file, such as /vault → /vault.html. Avoid a wildcard rewrite to index.html.

## 5. Connect the domains and authentication

1. Set WEB_ORIGIN on the backend to SITE and redeploy. Use the exact origin including https, without a path.
2. Supabase → Authentication → URL Configuration. Set Site URL to SITE and add SITE/login to Redirect URLs. Keep localhost redirects only for a project still used for local development. [Redirect guide](https://supabase.com/docs/guides/auth/redirect-urls)
3. Enable email confirmation. Configure [custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) and test delivery to an external mailbox before opening public signups.
4. In Google Cloud open the web OAuth client. Add SITE under Authorized JavaScript origins. Add the callback shown by Supabase under Authorized redirect URIs, normally https://PROJECT.supabase.co/auth/v1/callback. Set the app audience and test users appropriately.
5. Supabase → Authentication → Providers → Google. Enable the provider, enter the matching client ID and secret, and save. Only the client ID goes to the site. Leave nonce checking enabled. [Google setup](https://supabase.com/docs/guides/auth/social-login/auth-google)
6. Repeat the domain settings whenever switching to a custom domain. Test in a private browser window.

## 6. Connect tools

The user-facing plugin flow uses OAuth, so users connect in their AI client and approve collections in the browser. Direct scoped credentials remain available for advanced integrations that do not support the OAuth plugin flow.

For hosted OAuth connectors, follow the [plugin connection guide](plugins.md) and [Supabase OAuth guide](https://supabase.com/docs/guides/auth/oauth-server/getting-started). Set the authorization path to /oauth/consent. Apply ops/supabase-oauth-hook.sql after reviewing any existing hook. Set the exact resource URL in osmiumvault.oauth_settings. Enable the access token hook. Enable dynamic client registration if testing clients that use it, or explicitly register the chosen client and its exact callback when required. Set MCP_PUBLIC_URL on the API and NEXT_PUBLIC_MCP_URL on the site to the identical HTTPS API/mcp URL. Redeploy both. Check API/.well-known/oauth-protected-resource/mcp for the Supabase issuer. Check Supabase /.well-known/oauth-authorization-server/auth/v1 for PKCE and registration metadata. Verify the unauthenticated MCP challenge advertises the protected resource document. In two installed clients, approve read/write and read-only grants on the same sandbox collection. Save from the writer, compare the memory ID in My Vault and the reader, confirm a forbidden write is rejected, then verify revocation.

## 7. Release checks and recovery

The hosted API readiness endpoint is [https://osmiumvault-api.onrender.com/ready](https://osmiumvault-api.onrender.com/ready). It should return `{"status":"ready"}` after the database connection and migrations are available. The process health endpoint is `/health`; readiness is the stronger check for database-backed requests.

- Confirm email registration, confirmation link, password login, Google login and logout. Verify unrelated account B cannot see A's unique marker.
- In a disposable account, save via MCP, recall from the reader, confirm the ID in the feed and audit, and verify private collection denial. Check mobile layout, timeline, graph, pin/archive/restore, export and undo.
- For an automated smoke test, set LIVE_BASE_URL to the deployed API origin, LIVE_TEST_EMAIL and LIVE_TEST_PASSWORD to a confirmed disposable account in the local ignored .env. Run npm run verify:live. It writes temporary data, removes it and leaves audit history. Remove test credentials afterward. LIVE_LOCAL_BROWSER=1 is only for the local API and website.
- Run npm run monitor with LIVE_BASE_URL and METRICS_TOKEN locally. Investigate failed jobs, including historical failures. Monitor uptime, error rate, backups and delivery failures. Verify rate limiting distinguishes clients at the proxy.
- Record the deployed commit, database backup and matching encryption secret before releases. Roll back to a compatible application version on failure. Restore a backup to a separate database first if a migration needs recovery. Avoid destructive schema resets.

## Local container quick start

The root `compose.yaml` builds the backend, runs its migration service, then starts the API:

```powershell
docker compose config --quiet
docker compose up --build -d
npm.cmd run osmium -- status
```

Use `/health` for process health and `/ready` for database readiness. The API can expose authenticated `/metrics` when `METRICS_TOKEN` is configured. A healthy frontend does not establish that database, OAuth, or MCP connections are healthy.


