# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release entries are written by semantic-release from conventional commits.

## [Unreleased]

### Fixed

- An unparseable HTTP request target (e.g. `//h:99999/`) now gets a 400 response. It used to cause an unhandled promise rejection, which ends the process before the Host and S2S checks run. Any other error thrown while handling a request is now logged and answered with a 500 instead of becoming an unhandled rejection.

### Added

- Read-only MCP server for the Moovila Public API (WYREAI-333): 19 tools, one
  per GET endpoint in Moovila's published OpenAPI spec (v1, build 0.1.69.0),
  covering projects, project budgets, phases, tasks (all, per project, by ID),
  time entries, users, products, labor types, and the deprecated resource types.
- Fixed upstream origin `https://api.moovila.com`, every built URL checked to
  stay under `/PublicAPI/Report/`; GUID validation and percent-encoding for
  every ID; ISO 8601 validation for `lastChangedDate` (a `Z` or UTC offset is
  required); `offset`/`limit` paging with no auto-paging, `limit` always sent
  (default 20) and values above 100 rejected rather than silently capped.
- List output that exceeds the output cap is cut on a record boundary, stays
  valid JSON, and states how many records were shown and the offset to resume
  from.
- `Authorization: Bearer` upstream auth from `MOOVILA_ACCESS_TOKEN` (stdio,
  `AUTH_MODE=env`) or, in gateway mode, only from the per-request
  `X-Moovila-Access-Token` header.
- HTTP transport that refuses to start without a real `CONDUIT_S2S_SECRET`,
  verifies `X-Gateway-S2S` on every `/mcp` request, and honours
  `X-Conduit-Tool-Tiers` as narrow-only (an empty header exposes zero tools).
- Redirect refusal, 4 MiB bounded response reads, vendor error mapping with
  status, message, and request/trace id, and token redaction in tool output
  and logs.
- Dockerfile (digest-pinned base, non-root, `npm ci --ignore-scripts`), CI,
  release, gitleaks and mcp-assert workflows, stdio smoke script, and evals.
- Regression test that concurrent gateway requests with different tenant
  tokens each reach Moovila with their own token and get their own data.

### Security


- Bump vite to 7.3.8 (via lockfile refresh) to fix CVE-2026-140097 / GHSA-p4f5-76q4-ffq7 in the dev server (WYREAI-2194).
- JWT redaction runs in linear time. The earlier unanchored pattern was
  quadratic, so a long `eyJeyJ...` string in tenant-written data could block
  the shared sidecar's event loop for minutes.
- The access token is normalized once (trimmed, one `Bearer ` prefix removed)
  where it enters, so exact-match redaction in tool output and logs always
  targets the value actually sent upstream.
- A JSON error body with no recognized message field is reported by field
  name only, never echoed raw.

### Changed

- Release images are now signed with cosign keyless signing (Sigstore, GitHub OIDC), by digest. The release workflow pin moves to `WYRE-AI/reusable-workflows@4c8ca03`, and the caller grants `actions: read` where it was missing. See "Verifying the image" in the README.

