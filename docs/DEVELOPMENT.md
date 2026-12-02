# Development

## Prerequisites

- Node.js 20+
- npm
- (Optional) a local fleet gatekeeper for real data
- (Optional) Docker + Compose for container parity

## Setup

```bash
git clone https://github.com/ciphercall/vps-dashboard.git
cd vps-dashboard
npm ci
```

Create `.env` at the repo root (Vite loads it for `npm run dev`):

```bash
ADMIN_USER=admin
ADMIN_PASS=admin
SESSION_SECRET=dev-secret-at-least-32-chars-long
PORT=5173
VPS_IP=169.58.90.13
DB_PATH=./data/dashboard.db

# Fleet mode (local gatekeeper on 127.0.0.1:8010)
FLEET_URL=http://127.0.0.1:8010
FLEET_ADMIN_TOKEN=local-test-token
```

`FLEET_ADMIN_TOKEN` is the cheapest way to run in dev: it wins over any token
file, and the local fleet accepts whatever `FLEET_ADMIN_TOKEN`/`admin-token`
value it was started with (`local-test-token` in the gatekeeper's local test
harness).

If you do not set it, the dashboard falls back to
`config/fleet.json` → `adminTokenFile` (`/opt/fleet/secrets/admin-token`) and
then `./secrets/admin-token`. Without a token the public registry still loads,
but `/api/projects` returns registry-only data and `/api/fleet` reports
`status: token not configured`.

## Running with and without a fleet

| Scenario | What you see |
|---|---|
| Fleet running, token valid | Full fleet data: states, queue, builds, actions, SSE, logs. |
| Fleet running, no token | Registry data, `statusOk: false`, amber banner, actions fail with `no_token`. |
| Fleet down | `config/projects.json` fallback, red/amber "fleet API unreachable" banner, `source: "fallback"`. |

The fallback path is intentional: the page must render (and not crash) when the
fleet is restarting.

To run a local fleet, see `on-demand-gatekeeper/docs/FLEET.md`
(`FLEET_ENV=local`, `node scripts/local-fleet-test.js`). The dashboard only needs
`http://127.0.0.1:8010` and the token.

## Run

```bash
npm run dev          # Vite dev server (HMR)
npm run build        # production build (adapter-node -> build/)
npm run preview      # preview the production build
```

## Type checking

```bash
npm run check        # svelte-kit sync + svelte-check
```

The repo is checked with `strict` TypeScript; keep `npm run check` at **0 errors
and 0 warnings**.

## Verifying the fleet wiring by hand

```bash
# summary strip payload
curl -s http://localhost:5173/api/fleet | jq

# merged registry + status
curl -s http://localhost:5173/api/projects | jq '.source, .stale, (.projects|length)'

# one project
curl -s http://localhost:5173/api/projects/gazi-portfolio | jq

# streaming (Ctrl-C to stop)
curl -N -b "dashboard_session=<cookie>" \
  http://localhost:5173/api/projects/gazi-portfolio/events
```

API requests need the `dashboard_session` cookie; log in through `/login` in a
browser, or grab the cookie from devtools.

## Project structure

```
vps-dashboard/
├── .github/workflows/deploy.yml
├── config/
│   ├── fleet.json            # fleet URL + token/paths (authoritative config)
│   └── projects.json         # legacy fallback only
├── deploy/
│   ├── docker-compose.yml
│   └── .env.example
├── docs/
├── src/
│   ├── app.css
│   ├── app.html
│   ├── hooks.server.ts        # auth, CSRF, scheduler start
│   ├── lib/
│   │   ├── server/            # fleet, projects, actions, ingest, db, metrics, docker, auth
│   │   ├── components/        # FleetSummary, ProjectRow, BuildProgress, badges, Gauge
│   │   ├── format.ts          # bytes/time/sha helpers
│   │   └── types.ts           # fleet API + dashboard types
│   └── routes/                # +page, login, logout, api/*
├── package.json
├── svelte.config.js
├── tsconfig.json
├── vite.config.ts
└── Dockerfile
```

## Working with host mounts locally

Host paths only exist on the VPS. Locally, either leave the defaults (the reads
simply miss and the UI shows "no report yet") or point env vars at fixtures:

```bash
# sample janitor log + usage report in the scratchpad or ./data
JANITOR_LOG=./data/docker-janitor.log \
FLEET_USAGE_PATH=./data/usage.json \
FLEET_ACCESS_LOG_DIR=./data/access \
npm run dev
```

`/host/fleet/...` and `/opt/fleet/...` are treated as the same directory: the
dashboard tries both spellings, so a config written for the container also works
locally when the path exists.

## Conventions

- Svelte 5 runes (`$state`, `$derived`, `$effect`) — no legacy reactive statements.
- TailwindCSS 4 with theme tokens in `app.css`.
- Server-only modules live under `src/lib/server/` and are never imported by client code.
- The admin token is server-side only: never place it in a URL, a prop or a
  client-side `fetch`.
- Project mutations go through `runProjectAction()` so all four routes behave identically.
- No edits to the gatekeeper or target projects; consume the documented API only.

## Debugging

- Dashboard logs: `docker logs -f vps-dashboard` (container) or stdout (dev).
- SQLite inspection: `sqlite3 /data/dashboard.db` (or `./data/dashboard.db`).
- Fleet unreachable? `curl -s http://127.0.0.1:8010/_fleet/healthz`.
- Token problem? `/api/fleet` reports the error string; `GET /_fleet/status`
  should 403 without a token and 200 with the right one.
- SSE not updating? Check the drawer's "streaming/stream closed" chip; the
  proxy route is `/api/projects/:slug/events`.
