# Configuration

The dashboard is configured from two places:

1. **`config/fleet.json`** — fleet connection (URL, admin token, usage/log paths). Committed, safe: it holds paths only, never a token value.
2. **Environment** — secrets, host details and optional overrides.

`config/projects.json` is a **legacy fallback only**. It is used when the fleet
API cannot be reached, and it is never the source of truth.

## Environment variables

| Variable | Required | Default | Description |
|---|---|---|---|
| `ADMIN_USER` | yes | `admin` | Dashboard login username |
| `ADMIN_PASS` | yes | — | Dashboard login password |
| `SESSION_SECRET` | yes | — | 32+ char secret used to sign `dashboard_session` |
| `PORT` | no | `3000` | Listen port (`8030` on the VPS) |
| `NODE_ENV` | no | — | `production` in deploy |
| `FLEET_URL` | no | `config/fleet.json` `baseUrl` | Fleet gatekeeper base URL (`http://127.0.0.1:8010`) |
| `FLEET_ADMIN_TOKEN` | no | — | Admin token value. Wins over any token file. Use for local dev. |
| `FLEET_ADMIN_TOKEN_FILE` | no | `config/fleet.json` `adminTokenFile` | File containing the admin token (trimmed) |
| `FLEET_CONFIG` | no | `config/fleet.json` | Alternate config file path |
| `FLEET_REGISTRY_PATH` | no | `config/fleet.json` `registryPath` | Registry directory (diagnostics; the API is authoritative) |
| `FLEET_USAGE_PATH` | no | `config/fleet.json` `usagePath` | Janitor usage report, read when the API call fails |
| `FLEET_ACCESS_LOG_DIR` | no | `config/fleet.json` `accessLogDir` | Per-project access logs for visitor ingestion |
| `JANITOR_LOG` | no | `config/fleet.json` `janitorLog` | Janitor log parsed by `/api/storage` |
| `PROJECTS_CONFIG` | no | `config/projects.json` | Legacy fallback project list |
| `DB_PATH` | no | `./data/dashboard.db` | SQLite database file |
| `HOST_PROC` / `HOST_SYS` / `HOST_FS` | no | `/proc` / `/sys` / `/` | Host mounts for `systeminformation` |
| `VPS_IP` | no | `169.58.90.13` | Displayed VPS IP |
| `VISITS_RETENTION_DAYS` | no | `0` | `0` = dry run; `N` = prune visits older than N days |

The admin token is resolved in this order: `FLEET_ADMIN_TOKEN` → the first
readable file among the configured `adminTokenFile`, its `/opt/fleet` ↔
`/host/fleet` counterpart, and `./secrets/admin-token`. It is sent only in the
`X-Admin-Token` header — never in a query string, never to the browser.

## `config/fleet.json`

```json
{
  "baseUrl": "http://127.0.0.1:8010",
  "adminTokenFile": "/opt/fleet/secrets/admin-token",
  "registryPath": "/host/github/on-demand-gatekeeper/config/projects",
  "usagePath": "/opt/fleet/state/usage.json",
  "accessLogDir": "/opt/fleet/logs/access",
  "janitorLog": "/host/root/var/log/docker-janitor.log"
}
```

| Key | Meaning |
|---|---|
| `baseUrl` | Fleet gatekeeper origin. It listens on loopback only. |
| `adminTokenFile` | Host path of the token file (`/opt/fleet/secrets/admin-token`). |
| `registryPath` | Registry directory the **fleet** reads (`config/projects/*.json`). |
| `usagePath` | Janitor usage report written by `ops/docker-janitor.sh`. |
| `accessLogDir` | Directory with one JSONL access log per project slug. |
| `janitorLog` | Janitor stdout log (host path, visible under `/host/root`). |

**Path resolution.** The host keeps fleet state under `/opt/fleet`; the
container mounts the same directory at `/host/fleet`. For every configured
`/opt/fleet/...` path the dashboard tries the host path first and the
container spelling second (and vice versa). Relative paths resolve against the
process working directory.

**Who writes what.** The fleet owns `usagePath` and `accessLogDir`; the
dashboard only reads them. Tokens are never stored in this file.

## Legacy `config/projects.json`

Used only when `GET /_fleet/registry` fails. Array of entries:

| Field | Type | Description |
|---|---|---|
| `id` | string | Stable key (matches the fleet slug) |
| `name` | string | Display name |
| `tier` | `live` \| `demo` \| `showcase` | Optional; defaults to `live` |
| `publicUrl` | string | Link shown in the UI |
| `hostnames` | string[] | Optional; falls back to the `publicUrl` host |
| `logSources` | string[] | Optional extra access-log paths |
| `healthUrl` | string | Display only in fallback mode |

State, queue position, build SHA, image tag and DB flags are not available in
fallback mode: the page marks the snapshot as stale (`source: "fallback"`,
`stale: true`) and every action returns an error until the fleet is reachable.

## Fleet API contract used by the dashboard

All admin calls send `X-Admin-Token`.

| Method | Path | Auth | Used for |
|---|---|---|---|
| GET | `/_fleet/healthz` | public | Fleet liveness + mode in the summary strip |
| GET | `/_fleet/registry` | public | Project metadata (the authoritative list) |
| GET | `/_fleet/status` | token | Warm pool, queue, builds, memory, per-project live state |
| GET | `/_fleet/projects/:slug` | token | Detail incl. `lastLogs` |
| POST | `/_fleet/projects/:slug/deploy` | token | Wake (202, async) |
| POST | `/_fleet/projects/:slug/redeploy` | token | Stop + rebuild/start (202, async) |
| POST | `/_fleet/projects/:slug/teardown` | token | Stop, release warm slot (200) |
| POST | `/_fleet/projects/:slug/reset-db` | token | Drop + recreate demo DB (202, destructive) |
| GET | `/_fleet/projects/:slug/events` | token | SSE, `event: state`, proxied by the dashboard |
| GET | `/_fleet/projects/:slug/logs?tail=200` | token | Container logs (plain text) |
| GET | `/_fleet/usage` | token | Janitor per-project disk report (`{available:false}` before the first pass) |

### States

`cold`, `idle`, `queued`, `provisioning`, `building`, `starting`, `ready`,
`stopping`, `error`, `showcase`.

The UI disables Deploy/Redeploy/Teardown/Reset DB while a project is in
`queued`, `provisioning`, `building`, `starting` or `stopping`, and shows the
queue position for queued projects.

### Tiers

| Tier | Behaviour |
|---|---|
| `live` | Pinned production stacks; never auto-evicted. Full action set. |
| `demo` | On-demand, LRU-evictable. Full action set. |
| `showcase` | Static page served by the fleet; no container, no DB. **Open only.** |

## Adding a project

The dashboard has no per-project configuration any more:

1. Add `on-demand-gatekeeper/config/projects/<slug>.json` (see the gatekeeper
   docs) with `tier`, `enabled`, hostnames/routes, repo/compose, health,
   database and resources.
2. Validate with `npm run validate:registry` in `on-demand-gatekeeper`.
3. Reload the fleet (`POST /_fleet/reload`) or wait for its registry mtime
   watcher. The dashboard picks the entry up on its next 10 s poll.
4. Enable it (`enabled: true`) when the deploy artifacts are ready; the row
   shows a `disabled` chip until then.

No dashboard restart is needed, and nothing is added to `config/projects.json`.
