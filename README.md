# Moovila MCP Server

A read-only [Model Context Protocol](https://modelcontextprotocol.io) server for the
[Moovila](https://moovila.com) Public API. MSPs use it to report on projects, budgets,
tasks, and time across their customers: project profitability, labor tracking, and
billing reconciliation.

Every tool maps to one endpoint in Moovila's published OpenAPI spec
(`https://api.moovila.com/PublicAPI/swagger/v1/swagger.json`, "PublicAPI API" v1,
build 0.1.69.0). That spec has 19 endpoints, all `GET`, so this server cannot change
anything in Moovila.

## Tools

| Tool | Endpoint | Parameters |
| --- | --- | --- |
| `moovila_projects_list` | `GET /PublicAPI/Report/Project` | `lastChangedDate`, `offset`, `limit` |
| `moovila_projects_get` | `GET /PublicAPI/Report/Project/{projectID}` | `projectID` |
| `moovila_project_budgets_list` | `GET /PublicAPI/Report/ProjectBudget` | `lastChangedDate`, `offset`, `limit` |
| `moovila_project_budgets_get` | `GET /PublicAPI/Report/ProjectBudget/{projectID}` | `projectID` |
| `moovila_phases_list` | `GET /PublicAPI/Report/Phase` | `lastChangedDate`, `offset`, `limit` |
| `moovila_phases_get` | `GET /PublicAPI/Report/Phase/{phaseID}` | `phaseID` |
| `moovila_tasks_list` | `GET /PublicAPI/Report/Task` | `lastChangedDate`, `offset`, `limit` |
| `moovila_tasks_list_for_project` | `GET /PublicAPI/Report/Task/TasksForProject` | `projectID` (required here), `offset`, `limit` |
| `moovila_tasks_get` | `GET /PublicAPI/Report/Task/{taskID}` | `taskID` |
| `moovila_time_entries_list` | `GET /PublicAPI/Report/TimeEntry` | `lastChangedDate`, `offset`, `limit` |
| `moovila_time_entries_get` | `GET /PublicAPI/Report/TimeEntry/{timeEntryID}` | `timeEntryID` |
| `moovila_users_list` | `GET /PublicAPI/Report/User` | `offset`, `limit` |
| `moovila_users_get` | `GET /PublicAPI/Report/User/{userID}` | `userID` |
| `moovila_products_list` | `GET /PublicAPI/Report/Product` | `offset`, `limit` |
| `moovila_products_get` | `GET /PublicAPI/Report/Product/{productID}` | `productID` |
| `moovila_labor_types_list` | `GET /PublicAPI/Report/LaborType` | none |
| `moovila_labor_types_get` | `GET /PublicAPI/Report/LaborType/{laborTypeID}` | `laborTypeID` |
| `moovila_resource_types_list` | `GET /PublicAPI/Report/ResourceType` (deprecated by Moovila) | none |
| `moovila_resource_types_get` | `GET /PublicAPI/Report/ResourceType/{resourceTypeID}` (deprecated by Moovila) | `resourceTypeID` |

Notes:

- Every ID is a GUID and is validated as one before any request is made.
- Paging is `offset` + `limit`, and the server never fetches more than one page per
  call. `limit` is always sent: 20 when omitted (spec-shaped Project records are about
  2 KB, so 20 fit the 60,000-character output cap). The spec's own default is 100 and it
  has no maximum, so this server accepts 1-100 and rejects larger values rather than
  quietly capping them.
- List responses are JSON arrays. If a page is over the output cap, it is cut on a
  record boundary (still valid JSON) and a note says how many records were shown and
  which offset to resume from. A page with fewer records than `limit`, and no such note,
  is the last one.
- `lastChangedDate` gives incremental syncs on the endpoints that support it. It must
  be an ISO 8601 date-time with `Z` or a UTC offset; zone-less values are rejected
  because ASP.NET may read them as the server's local time. Whether the bound is
  inclusive is not yet verified against a live tenant.
- The spec marks `projectID` on `TasksForProject` as optional. This server requires it,
  because without it the call is the same as `moovila_tasks_list`.

## Authentication

Moovila uses OAuth 2.0 authorization code with refresh tokens, through an
**App Registration** the MSP creates in Moovila. That needs:

- a Moovila plan that includes the API ("Advanced Integrations & API", Enterprise), and
- a Moovila user with the **Integrations Manager** permission.

The App Registration provides a Client ID (a GUID) and a Client Secret. The
authorization URL is shown on the App Registration edit screen
(`https://app.moovila.com/oauth/index.html` is Moovila's example value, not a
guaranteed constant). The token URL is `https://api.moovila.com/Security/OAuth/token`
(form-encoded body). Moovila's docs say scopes are not enforced against the API, so a
token can read everything the consenting user can see. Consent with a dedicated,
least-privileged Moovila user.

Notes for the Conduit OAuth entry (gateway side, not this server), from Moovila's help
center; none is verified against a live tenant yet:

- Bring-your-own-client: each MSP's App Registration has its own Client ID and secret.
- Request the scopes selected in the App Registration (`ProjectTaskRead`, `UsersRead`,
  `TimeEntriesRead`, `LookupTablesRead`), not the spec's `readAccess`/`writeAccess`.
- Moovila's code example authorizes with `response_mode=query`.
- Moovila's code example also sends `redirect_uri` on the `refresh_token` request.
  Confirm on a live tenant whether refresh works without it before relying on silent
  refresh.

This server only ever handles the short-lived **access token**, sent upstream as
`Authorization: Bearer <token>`. The client secret and refresh token stay in the
gateway.

- **stdio / `AUTH_MODE=env`:** the token comes from `MOOVILA_ACCESS_TOKEN`.
- **`AUTH_MODE=gateway`** (the container default): the token comes only from the
  per-request `X-Moovila-Access-Token` header. The environment is never read, and a
  request without the header gets HTTP 401.

The spec also lists an OAuth password grant (`/Security/Connect/token`). It is
undocumented in Moovila's help center and would mean storing a user password, so this
server does not support it.

## Tool tiers

Every tool is `read` tier and annotated `readOnlyHint: true, destructiveHint: false`.
`MOOVILA_TOOL_TIERS` defaults to `read`. In HTTP mode, Conduit may send
`X-Conduit-Tool-Tiers` to narrow the set for one request. It can never widen it, and a
present but empty header exposes zero tools.

## Configuration

See [`.env.example`](.env.example). Main settings:

| Variable | Default | Purpose |
| --- | --- | --- |
| `MOOVILA_ACCESS_TOKEN` | none | Access token for stdio and `AUTH_MODE=env` |
| `AUTH_MODE` | `env` (image: `gateway`) | `env` or `gateway`; anything else fails closed |
| `MOOVILA_TOOL_TIERS` | `read` | Enabled tiers |
| `MCP_TRANSPORT` | `stdio` (image: `http`) | `stdio` or `http` |
| `MCP_HTTP_HOST` / `MCP_HTTP_PORT` | `127.0.0.1` / `8080` | HTTP bind address |
| `CONDUIT_S2S_SECRET` | none | Required for HTTP; at least 32 characters, not a placeholder |
| `MCP_ALLOWED_HOSTS` | unset | Optional Host-header allowlist for `/mcp` |
| `MOOVILA_REQUEST_TIMEOUT_MS` | `30000` | Upstream timeout |
| `MOOVILA_MAX_UPSTREAM_BYTES` | `4194304` | Upstream body cap, enforced while streaming |
| `MOOVILA_MAX_RESPONSE_CHARS` | `60000` | Tool output cap (after redaction) |

## Running

### stdio

```sh
npm ci --ignore-scripts
npm run build
MOOVILA_ACCESS_TOKEN=... node dist/index.js
```

### HTTP behind the Conduit gateway

```sh
docker build --platform linux/amd64 -t moovila-mcp .
docker run -p 127.0.0.1:8080:8080 -e CONDUIT_S2S_SECRET="$(openssl rand -hex 32)" moovila-mcp
```

The gateway signs each request with `X-Gateway-S2S` and sends the tenant's access token
on `X-Moovila-Access-Token`. `/health` is unauthenticated and returns no credentials.

## Security

- Fixed upstream origin (`https://api.moovila.com`). There is no base-URL input, and
  every built URL is checked to stay on that origin, under `/PublicAPI/Report/`, at
  exactly the expected path.
- `GET` only, with no request body. Redirects are refused, never followed.
- Path IDs reject `.`, `..`, `/`, `\`, encoded separators, and control characters, must
  be GUIDs, and are percent-encoded. Undeclared tool arguments are dropped.
- Response bodies are capped at 4 MiB while streaming.
- Tool output and logs are redacted: the token in use (exact match, in the same
  normalized form that is sent upstream), Bearer values, JWT-shaped strings, and
  credential-named JSON keys. Redaction runs in linear time, so tenant-written text
  cannot stall the shared process.
- A JSON error body with no recognized message field is reported by field name only,
  never echoed raw.
- HTTP startup fails closed without a strong `CONDUIT_S2S_SECRET`. Gateway mode locks
  the process out of environment credentials.
- The image runs as a non-root user, from a digest-pinned base, with no secrets in
  build args or environment.

Not yet verified against a live tenant: token lifetimes, refresh-token rotation, PKCE
and `iss` behaviour, `lastChangedDate` inclusiveness, refresh without `redirect_uri`,
and rate limits (none documented). Record sizes are estimated from the spec schemas
(Project about 2 KB), not measured.

## Development

```sh
npm ci --ignore-scripts
npm run build
npm test
npm run lint
npm run lint:destructive
npm run typecheck
npm run smoke
```

Tests mock `fetch`; nothing in the suite or the smoke script touches the network.

## Verifying the image

Release images on `ghcr.io/wyre-ai/moovila-mcp` are signed with
[cosign](https://docs.sigstore.dev/cosign/overview/) keyless signing (Sigstore,
GitHub OIDC) by the shared
[release workflow](https://github.com/WYRE-AI/reusable-workflows#verifying-the-image).
Releases published before signing was turned on are not signed.

**cosign v3 or later is required.** Images are signed with cosign v3, which uses
the new Sigstore bundle format; cosign v2 does not find the signature.

Resolve the tag to a digest, then verify the digest:

```bash
IMAGE=ghcr.io/wyre-ai/moovila-mcp
DIGEST=$(docker buildx imagetools inspect "$IMAGE:latest" --format '{{json .Manifest.Digest}}' | tr -d '"')

cosign verify "$IMAGE@$DIGEST" \
  --certificate-identity-regexp '^https://github\.com/WYRE-AI/reusable-workflows/\.github/workflows/mcp-server-release\.yml@.+$' \
  --certificate-oidc-issuer https://token.actions.githubusercontent.com \
  --certificate-github-workflow-repository WYRE-AI/moovila-mcp \
  --certificate-github-workflow-ref refs/heads/main \
  --certificate-github-workflow-trigger push
```

Deploy by the `@sha256:...` digest, not a tag. Each release's workflow summary
prints the digest and this command with the values filled in.

## License

Apache-2.0
