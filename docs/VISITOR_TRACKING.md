# Visitor Tracking

## Overview

Visitors are aggregated from the **fleet's access logs**. The gatekeeper writes
one JSON line per request to `/opt/fleet/logs/access/<slug>.log`, a stable
per-slug path that does not change when a container is recreated. The dashboard
tails those files, resolves the country offline with `geoip-lite`, and stores
rows in SQLite. CLF/combined and Docker json-file log lines are still parsed for
projects that expose their own nginx access log.

An optional `POST /api/track` beacon is available for projects that opt in.

## SQLite schema

```sql
CREATE TABLE visits (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  ip TEXT NOT NULL,
  country_code TEXT,
  country_name TEXT,
  path TEXT,
  user_agent TEXT,
  status INTEGER,
  ts INTEGER NOT NULL
);
CREATE INDEX idx_visits_project_ts ON visits(project_id, ts DESC);

CREATE TABLE log_state (
  path TEXT PRIMARY KEY,
  inode INTEGER,
  offset INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
```

## Log sources

The source list for a project comes from `src/lib/server/fleet.ts`
`accessLogPath(slug)`:

```
<FLEET_ACCESS_LOG_DIR or config/fleet.json accessLogDir>/<slug>.log
/opt/fleet/logs/access/<slug>.log        (host)
/host/fleet/logs/access/<slug>.log       (container mount)
```

`PROJECTS_CONFIG` entries can still add extra `logSources` paths, and a registry
entry that exposes `logSources` would win. Container-id paths
(`/var/lib/docker/containers/<id>/...`) are deliberately no longer used: they
change on every deploy and silently stop being tailed.

## Supported formats

**1. Fleet access log (primary)** — one JSON object per line:

```json
{"ts":1699999999999,"iso":"2026-01-01T00:00:00.000Z","slug":"gazi-portfolio",
 "host":"gazi.ciphercall.dev","method":"GET","path":"/","status":200,
 "ip":"203.0.113.7","ua":"Mozilla/5.0 ...","upstreamPort":8025}
```

Parsed fields: `ts` (or `iso`), `ip`, `path`, `status`, `ua`, `method`. Lines
without `path`/`ip` or without any fleet marker (`slug`, `host`,
`upstreamPort`) are ignored.

**2. Common / Combined Log Format (legacy)**

```
127.0.0.1 - - [10/Oct/2024:13:55:36 +0000] "GET /path HTTP/1.1" 200 2326 "-" "Mozilla/5.0 ..."
```

**3. Docker json-file envelope** wrapping either of the above.

Malformed lines are skipped (counted, not fatal).

## Real visitor IPs (X-Forwarded-For)

The fleet writes `req.socket.remoteAddress` or the first `X-Forwarded-For` value.
Behind Cloudflare Tunnel the socket address is `127.0.0.1`, so the useful value
is the forwarded one. When only a private address is available the UI labels the
row **local**; that is expected for history recorded before the fleet wrote
access logs.

## Ingestion cadence

- Tailer runs every **30 seconds** (singleton started in `hooks.server.ts`).
- For each project it reads bytes appended since the last offset, parses,
  geo-looks-up and inserts.
- The byte offset is persisted in `log_state`, so restarts do not re-ingest.
- A project that has never been requested has no log file yet (`stat` misses)
  and simply contributes nothing.

## Log rotation handling

On each tick the tailer `stat`s the file:

- If the size shrank or the inode changed → reset the offset to 0 and re-read.
- Otherwise read `[offset, size)` and keep a trailing partial line for the next
  tick.

## Geo lookup

`geoip-lite` (offline DB) resolves `country_code` and `country_name`. Unknown
IPs yield null country (flag omitted in UI).

## UI

Project row expands → nested paginated table:

| Column | Source |
|---|---|
| Timestamp | `ts` |
| IP | `ip` |
| Flag / country | `country_code` / `country_name` |
| Path | `path` |
| Status | `status` |
| User agent | `user_agent` (truncated) |

Plus a summary: visits today, visits last 7 days, top countries.

## Optional beacon (`POST /api/track`)

```js
fetch('https://dashboard.ciphercall.dev/api/track', {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify({ project_id: 'gazi-portfolio', path: location.pathname })
});
```

The endpoint inserts a visit row with the caller's IP and resolved country. Use
sparingly — log tailing is the primary source.

## Empty state

If a project shows "no visits yet":

1. Confirm the fleet has served traffic for it:
   `ls -la /opt/fleet/logs/access/<slug>.log` on the host, or
   `ls -la /host/fleet/logs/access/` inside the dashboard container.
2. Confirm `/host/fleet` is mounted read-only in `deploy/docker-compose.yml`.
3. Confirm `FLEET_ACCESS_LOG_DIR` (or `accessLogDir`) points at the same
   directory.
4. Trigger traffic to the project, wait 30 s, refresh.
5. Check dashboard logs: `docker logs vps-dashboard`.

## Retention

`VISITS_RETENTION_DAYS` controls pruning (see `maintenance.ts`); `0` means dry
run only. The storage panel shows the current row count and whether retention is
active.
