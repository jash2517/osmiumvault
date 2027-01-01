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

## Frontend session note

The frontend stores the current session in tab-scoped sessionStorage; it does not currently use an HttpOnly session cookie. Keep the backend and website on HTTPS in production.

