# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).
Release entries are written by semantic-release from conventional commits.

## [Unreleased]

### Added

- Read-only MCP server for the Moovila Public API (WYREAI-333): 19 tools, one
  per GET endpoint in Moovila's published OpenAPI spec (v1, build 0.1.69.0),
  covering projects, project budgets, phases, tasks (all, per project, by ID),
  time entries, users, products, labor types, and the deprecated resource types.
- Fixed upstream origin `https://api.moovila.com`, every built URL checked to
  stay under `/PublicAPI/Report/`; GUID validation and percent-encoding for
  every ID; ISO 8601 validation for `lastChangedDate`; `offset`/`limit`
  passed through unchanged with `limit` capped at 100 and no auto-paging.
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
