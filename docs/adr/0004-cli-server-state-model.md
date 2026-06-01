# 0004: CLI Server State Model

## Context

The CLI starts or reuses a local server so `roughdraft open <file.md>` works without manual process management.

## Decision

The server state file records the managed background process, port, URL, and start time. The CLI should reuse healthy managed servers, recover from stale state, and avoid claiming ownership of unrelated processes unless explicitly requested.

## Consequences

State handling must remain deterministic and testable. Stale-write protection and local-file boundary checks belong in the core server path.

## What This Explicitly Does Not Mean

The state file is not a project database, collaboration backend, sync system, or persistent document model.

## Clarification (2026-04-30): Remote Document Sessions

Remote document mode (see `docs/plans/2026-04-30-001-feat-remote-document-mode-plan.md`) introduces in-memory session state on the server: a map of registered remote-document sessions, each holding a CLI-supplied markdown file's bytes for the lifetime of the SSE connection.

This state is **deliberately not persisted in the state file**. Sessions live only in the running server process and are evicted on disconnect or server restart. The state file's role — managed background process, port, URL, start time — is unchanged. Treating remote-document sessions as transient in-memory state preserves the boundary above: the state file does not become a document model just because the server now hosts other machines' edits.

### Trust model and `ROUGHDRAFT_TOKEN`

The hosted Roughdraft is a write-capable peer for every connected CLI: a PUT to a session causes the CLI on the source machine to atomically rewrite the registered file on disk. Loopback-only deployments can rely on the OS for trust, but the moment the server binds to a non-loopback host (e.g. `ROUGHDRAFT_BIND_HOST=0.0.0.0` for Tailscale access), anyone reachable on that interface can register, read, or PUT.

The mitigation is a shared bearer token, `ROUGHDRAFT_TOKEN`:

- The server reads `ROUGHDRAFT_TOKEN` at startup. When set, all `/api/remote-document/*` endpoints require it (Authorization: Bearer header, or `?token=` query for the SSE endpoint specifically since `EventSource` can't set headers).
- `createServer()` refuses to bind to any non-loopback host without a token, returning a clear actionable error before listening.
- The CLI sends the same token via `Authorization: Bearer` on its register POST and SSE GET, and surfaces a 401 explicitly (suggesting the user set `ROUGHDRAFT_TOKEN`).
- The viewerUrl printed by the CLI includes `?token=...` so the browser tab can authenticate. The frontend forwards the token as a header on fetches and as `?token=` on the EventSource.

Loopback-only deployments stay back-compatible: no token required, no behavior change. The token is the contract that lets non-loopback deployments be safe; the secure-by-default startup guard is the contract that lets us ship the feature without expecting users to read documentation before exposing the endpoints.

### Clarification (2026-05-31): Token gates every `/api` endpoint, not just remote-document

Remote-document mode is not the only way to reach the server over a non-loopback bind. A reviewer on another LAN machine can also browse the **local-files** server directly (`http://<lan-ip>:7373/?path=…`). Those everyday endpoints — `/api/markdown-file` GET/PUT, `/api/pages`, `/api/review-*`, `/api/assets`, and `/api/files` (which serves arbitrary project files) — read and write disk, so leaving them open while the remote-document routes are gated would be an inconsistent and unsafe boundary.

Therefore, when `ROUGHDRAFT_TOKEN` is set, a single middleware requires it on **all** `/api/*` requests, not just `/api/remote-document/*`. Implications:

- Static SPA assets (the bundle and `index.html`) stay unauthenticated so the page can load, read `?token=` from the URL, and then authenticate its data calls. Only `/api/*` is gated.
- The `?token=` query form is accepted on the header-less GET endpoints that need it — SSE streams (`*/events`, `/api/open-requests`) and asset URLs (`/api/files`, used by `<img>`). Other GETs must use the `Authorization: Bearer` header, so the token is not needlessly spread across URLs/logs.
- The CLI sends the token on its own server calls too (status polling, `/api/open-request`, review watch); otherwise a tokened server would 401 its own management requests. CLI status polling stays on loopback, which a `0.0.0.0` bind still serves.
- `start`/`open`/`status` print a shareable URL built from the detected LAN IPv4 (overridable via `ROUGHDRAFT_PUBLIC_HOST`) with the token attached.

Tradeoff: the token rides in the share link, SSE URLs, and image URLs, so it can land in browser history and server logs. This is acceptable for the intended trusted-LAN/VPN scope (the same scope as remote-document mode) and is documented as such; it is not a public-internet posture.
