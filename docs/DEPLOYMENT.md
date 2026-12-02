# Deployment

## VPS target

- Host: `169.58.90.13` (Contabo Cloud VPS 6, Ubuntu 24.04.5 LTS, 6 vCPU / 12 GB)
- Dashboard: `127.0.0.1:8030` (host network), published as `https://dashboard.ciphercall.dev` through the `ciphercall-vps` Cloudflare Tunnel
- Fleet gatekeeper: `127.0.0.1:8010` (same host)
- Install dir: `/opt/github/vps-dashboard`
- Deploy script: `/opt/deploy-vps-dashboard.sh`

The dashboard container runs with `network_mode: host`, so it reaches the fleet
on `127.0.0.1:8010` directly — no Docker network plumbing.

## What the fleet must provide

The fleet install script creates these on the same host:

| Path | Written by | Read by the dashboard |
|---|---|---|
| `/opt/fleet/secrets/admin-token` | fleet (`install-vps-fleet.sh`) | yes (token) |
| `/opt/fleet/state/usage.json` | janitor | yes (storage panel fallback) |
| `/opt/fleet/logs/access/<slug>.log` | fleet router | yes (visitor ingestion) |
| `/opt/github/on-demand-gatekeeper/config/projects/*.json` | operator | yes (registry path; the API is authoritative) |
| `/var/log/docker-janitor.log` | janitor | yes (last pass) |

## Deploy steps

```bash
# 1. Clone
mkdir -p /opt/github
git clone https://github.com/ciphercall/vps-dashboard.git /opt/github/vps-dashboard
cd /opt/github/vps-dashboard

# 2. Create env (never commit)
cat > deploy/.env <<'EOF'
ADMIN_USER=admin
ADMIN_PASS=<generated strong password>
SESSION_SECRET=<random 32+ chars>
NODE_ENV=production
PORT=8030
VPS_IP=169.58.90.13
DB_PATH=/data/dashboard.db
HOST_PROC=/host/proc
HOST_SYS=/host/sys
HOST_FS=/host/root

# Fleet mode
FLEET_URL=http://127.0.0.1:8010
FLEET_CONFIG=/host/github/vps-dashboard/config/fleet.json
FLEET_ADMIN_TOKEN_FILE=/host/fleet/secrets/admin-token
FLEET_USAGE_PATH=/host/fleet/state/usage.json
FLEET_ACCESS_LOG_DIR=/host/fleet/logs/access
JANITOR_LOG=/host/root/var/log/docker-janitor.log
PROJECTS_CONFIG=/host/github/vps-dashboard/config/projects.json   # legacy fallback only
EOF
chmod 600 deploy/.env

# 3. Firewall: only the dashboard port is published. The fleet stays on loopback.
ufw allow 8030/tcp

# 4. Deploy script
cat > /opt/deploy-vps-dashboard.sh <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
cd /opt/github/vps-dashboard
git pull --ff-only
docker compose -f deploy/docker-compose.yml --env-file deploy/.env build
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d
EOF
chmod +x /opt/deploy-vps-dashboard.sh

# 5. Run
/opt/deploy-vps-dashboard.sh

# 6. Verify
curl -s http://127.0.0.1:8030/healthz
curl -s http://127.0.0.1:8010/_fleet/healthz
curl -I https://dashboard.ciphercall.dev/
docker ps --format '{{.Names}} {{.Status}}' | grep vps-dashboard
```

The admin token itself is **not** copied into the dashboard env; it is read
from `/opt/fleet/secrets/admin-token` through the read-only `/host/fleet` mount.
Rotating the token needs no dashboard restart (the file mtime is re-read).

## `deploy/docker-compose.yml`

```yaml
services:
  dashboard:
    build: { context: .., dockerfile: Dockerfile }
    container_name: vps-dashboard
    network_mode: host
    restart: unless-stopped
    environment:
      - NODE_ENV=production
      - PORT=8030
      - HOST_PROC=/host/proc
      - HOST_SYS=/host/sys
      - HOST_FS=/host/root
      - VPS_IP=169.58.90.13
      - ADMIN_USER=${ADMIN_USER}
      - ADMIN_PASS=${ADMIN_PASS}
      - SESSION_SECRET=${SESSION_SECRET}
      - FLEET_URL=${FLEET_URL:-http://127.0.0.1:8010}
      - FLEET_CONFIG=/host/github/vps-dashboard/config/fleet.json
      - FLEET_ADMIN_TOKEN_FILE=/host/fleet/secrets/admin-token
      - FLEET_USAGE_PATH=/host/fleet/state/usage.json
      - FLEET_ACCESS_LOG_DIR=/host/fleet/logs/access
      - PROJECTS_CONFIG=/host/github/vps-dashboard/config/projects.json
      - DB_PATH=/data/dashboard.db
    volumes:
      - /proc:/host/proc:ro
      - /sys:/host/sys:ro
      - /:/host/root:ro
      - /var/run/docker.sock:/var/run/docker.sock:ro
      - /opt/github:/host/github:ro
      - /opt/fleet:/host/fleet:ro      # token, usage report, access logs
      - dashboard-data:/data
    logging:
      driver: json-file
      options:
        max-size: "10m"
        max-file: "3"
volumes:
  dashboard-data:
```

`/opt/fleet` is mounted **read-only**: the dashboard consumes fleet state, it
never writes it. Everything under it (secrets included) is 0600/0700 on the
host; only the container's read access is granted.

## Dockerfile

Unchanged: multi-stage `node:20-alpine`, `npm ci`, `npm run build`,
`node build/index.js`, with `config/` copied into the image so
`config/fleet.json` travels with it.

## Verifying fleet mode after deploy

```bash
# dashboard -> fleet wiring
docker logs --tail 50 vps-dashboard | grep -i fleet
curl -s http://127.0.0.1:8030/api/fleet | head -c 400
curl -s http://127.0.0.1:8030/api/projects | head -c 400

# registry + status directly
curl -s http://127.0.0.1:8010/_fleet/registry | head -c 300
TOKEN=$(cat /opt/fleet/secrets/admin-token)
curl -s -H "X-Admin-Token: $TOKEN" http://127.0.0.1:8010/_fleet/status | head -c 300

# a project action through the dashboard (requires the session cookie)
curl -s -X POST -H 'Content-Type: application/json' \
  -b "dashboard_session=<cookie>" \
  http://127.0.0.1:8030/api/projects/<slug>/deploy
```

Expected: `/api/fleet` returns `ok: true` with a non-zero `maxWarmProjects`,
`/api/projects` returns `source: "fleet"`, and every registry entry appears
grouped by tier. If `/api/fleet` returns `ok: false` and `/api/projects` reports
`source: "fallback"`, the dashboard cannot reach the fleet or read the token.

## Rollback

```bash
cd /opt/github/vps-dashboard
git log --oneline -5
git checkout <previous-sha>
/opt/deploy-vps-dashboard.sh
```

The SQLite DB lives in the `dashboard-data` volume and survives rebuilds. The
fleet is untouched by a dashboard rollback; the pre-fleet dashboard can be
restored the same way and will read its old `config/projects.json`.

## HTTPS / access

Served at **`https://dashboard.ciphercall.dev`** through the Cloudflare Tunnel
(TLS at the edge, `127.0.0.1:8030` origin) behind a Cloudflare Access
application. The session cookie is `Secure` whenever the request arrives over
HTTPS (`X-Forwarded-Proto: https`), and stays usable on plain-HTTP localhost for
development.

Tunnel ingress and DNS live in `universal_tunnel_deployment/vps/`; see
[`VPS_DEPLOYMENT.md`](../../VPS_DEPLOYMENT.md#domain--https-ciphercalldev).

## CI/CD (GitHub Actions)

`.github/workflows/deploy.yml` SSHes into the VPS and runs
`/opt/deploy-vps-dashboard.sh`, which does the `git pull` and compose rebuild
there. No new secrets are needed for fleet mode — the token is read from the
host mount at runtime.
