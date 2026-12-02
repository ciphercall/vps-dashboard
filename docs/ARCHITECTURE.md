# Architecture

The dashboard is **registry-driven**. The source of truth for which projects
exist, their tier, hostnames, resources and live state is the fleet gatekeeper
(`on-demand-gatekeeper`) admin API, not a static file in this repo.

```
Browser ──► dashboard (SvelteKit, adapter-node, :8030)
              │
              │  HTTP + X-Admin-Token (server-side only)
              ▼
            fleet gatekeeper 127.0.0.1:8010   (one process, 34 registry entries)
              ├─ /_fleet/registry   public  project metadata + state
              ├─ /_fleet/status     token   queue, warm pool, builds, memory
              ├─ /_fleet/projects/* token   detail, logs, SSE, deploy/…
              ├─ /_fleet/usage      token   janitor disk report
              └─ proxy → per-project compose stacks (loopback upstream ports)
```

Nothing in `on-demand-gatekeeper` or in the individual project repos is
modified or imported; the dashboard only speaks HTTP to the fleet.

## Request flow (dashboard)

| Dashboard route | Upstream | Notes |
|---|---|---|
| `GET /api/projects` | `/_fleet/registry` + `/_fleet/status` | merged per slug; 3 s cache |
| `GET /api/projects/:slug` | `/_fleet/projects/:slug` | status + `lastLogs` |
| `POST /api/projects/:slug/deploy` | `/_fleet/projects/:slug/deploy` | 202, async |
| `POST /api/projects/:slug/redeploy` | `/_fleet/projects/:slug/redeploy` | 202, async |
| `POST /api/projects/:slug/teardown` | `/_fleet/projects/:slug/teardown` | 200 |
| `POST /api/projects/:slug/reset-db` | `/_fleet/projects/:slug/reset-db` | 202, destructive |
| `GET /api/projects/:slug/events` | `/_fleet/projects/:slug/events` | SSE proxy, `event: state` |
| `GET /api/projects/:slug/logs?tail=200` | `/_fleet/projects/:slug/logs` | plain text, optional `download=1` |
| `GET /api/fleet` | `/_fleet/healthz` + `/_fleet/status` + registry | summary strip payload |
| `GET /api/storage` | `/_fleet/usage` + `/_fleet/status` | plus host disk, janitor log, visits |
| `GET /api/projects/:slug/visits(/summary)` | SQLite | unchanged |
| `POST /api/track` | SQLite | optional beacon, unchanged |

`/api/storage` also reads the janitor log from the host mount and the root
filesystem figures from `systeminformation`; `/api/vps` and `/api/metrics` are
unchanged.

## Modules

| Module | Responsibility |
|---|---|
| `src/lib/server/fleet.ts` | Typed fleet HTTP client. Config resolution (`config/fleet.json` + `FLEET_*` env), admin token loading, request timeouts, `FleetError`, `accessLogPath()`, SSE stream opener. |
| `src/lib/server/projects.ts` | Merges `/_fleet/registry` with `/_fleet/status` into the dashboard `Project` shape. Falls back to `config/projects.json` (`source: "fallback"`, `stale: true`) when the fleet is unreachable; never throws at the page. |
| `src/lib/server/actions.ts` | The four mutation proxies, so `deploy`/`redeploy`/`teardown`/`reset-db` routes cannot drift. |
| `src/lib/server/ingest.ts` | Visitor log tailer: parses the fleet's JSON access lines (primary) and CLF/combined lines (legacy), resolves country with `geoip-lite`, stores rows in SQLite. |
| `src/lib/server/maintenance.ts` | Visits retention + `VACUUM` (unchanged). |
| `src/lib/server/db.ts` | `better-sqlite3` schema (`visits`, `log_state`) + queries. |
| `src/lib/server/metrics.ts` | `systeminformation` wrappers with host env + 5 s cache. |
| `src/lib/server/docker.ts` | `docker ps` / stats for the VPS panel. |
| `src/lib/server/auth.ts` | Signed `dashboard_session` cookie (`SESSION_SECRET`). |

## Frontend

| Component | Responsibility |
|---|---|
| `+page.svelte` | Hero, stale/unreachable banners, fleet summary, VPS + gauges, storage panel, search + tier filters, tier-grouped project tables (Live / Demos / Showcase), 10 s refresh. |
| `FleetSummary.svelte` | Warm/max bar, queue, builds, RAM headroom, disk free, janitor usage total, tier counts. |
| `ProjectRow.svelte` | One project: tier badge, state badge, queue badge, hostnames, internal port, resources, build SHA + image tag, DB mode, actions (tier-aware), confirm dialogs, expandable visits table. |
| `BuildProgress.svelte` | Right-hand log drawer. Streams `/api/projects/:slug/events`, shows the phase stepper + progress, `lastError` + **Retry** on `error`, stops the stream on `ready`, and shows `/_fleet/projects/:slug/logs` output. |
| `StatusBadge.svelte` | All fleet states (`cold`, `idle`, `queued`, `provisioning`, `building`, `starting`, `ready`, `stopping`, `error`, `showcase`) plus legacy aliases. |
| `TierBadge.svelte` | `live` / `demo` / `showcase` badge with `pinned` marker. |
| `QueueBadge.svelte` | `#n in queue` chip. |
| `Gauge.svelte`, `CountryFlag.svelte` | Unchanged. |

## Live state and fallback

- `state` comes from the fleet (`cold → queued → provisioning → building →
  starting → ready → stopping → idle | error`).
- `/_fleet/registry` is public; `/_fleet/status` needs the admin token. If the
  registry works but the status call fails, the page shows registry data with an
  amber "status failed" banner (`statusOk: false`).
- If the registry itself is unreachable, `config/projects.json` is rendered with
  a loud "fleet unreachable" banner. It is a stale snapshot: states are
  `unknown` and actions will fail until the fleet is back.

## Auth and CSRF

1. `/login` POSTs to `/api/auth/login`; a signed `dashboard_session` cookie is
   set (httpOnly, SameSite=Lax, `Secure` when the request protocol is HTTPS —
   `X-Forwarded-Proto` is honoured, so local HTTP login still works).
2. `hooks.server.ts` verifies the cookie for every route except `/login`,
   `/api/auth/login`, `/api/auth/logout`, `/logout` and `/healthz`.
3. State-changing requests are rejected (`403`) when `Sec-Fetch-Site` is
   cross-site or the `Origin` host differs from the request host. Requests with
   no `Origin` (curl, health checks) are allowed and still need the cookie.
4. The fleet admin token never reaches the browser: it is only added as
   `X-Admin-Token` on server-side `fetch` calls, including the SSE proxy.

## Host mounts (container)

| Container path | Host source | Purpose |
|---|---|---|
| `/host/proc` | `/proc` | CPU, memory |
| `/host/sys` | `/sys` | system info |
| `/host/root` | `/` | disk stats, `/etc/os-release`, janitor log |
| `/var/run/docker.sock` | host socket | docker version / container count |
| `/host/github` | `/opt/github` | fleet registry (`config/projects/*.json`), project repos |
| `/host/fleet` | `/opt/fleet` | admin token, janitor usage report, access logs (read-only) |
| `/data` | named volume | SQLite persistence |

The dashboard only **reads** `/opt/fleet`; it never writes fleet state.

## Metrics caching

`metrics.ts` samples every 5 s and keeps the last sample in memory; API requests
return the cached sample and trigger a background refresh. Project data is
cached for 3 s in `projects.ts` and de-duplicated while a refresh is in flight,
so a 10 s page poll costs one registry + one status call.

## Visits ingestion

A singleton tailer started from `hooks.server.ts` runs every 30 s. For each
project it reads the fleet's access log (`accessLogDir/<slug>.log`, resolved to
`/host/fleet/logs/access/<slug>.log` inside the container), parses appended
JSON lines, resolves the country and inserts rows. Rotation is detected by
inode / size shrink. See [`VISITOR_TRACKING.md`](VISITOR_TRACKING.md).

## Storage guardrails

`GET /api/storage` reports free/used root disk, the last janitor pass (parsed
from `janitorLog`), the visits row count, the fleet warm/queue summary and the
janitor's per-project usage report (`/_fleet/usage`, falling back to reading
`usagePath` when the fleet is restarting). Usage entries that are not in the
registry are labelled **orphan** in the UI; nothing is ever deleted from here.
