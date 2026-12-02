import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import fs from 'node:fs';
import { getMetrics } from '$lib/server/metrics';
import { getVisitStats } from '$lib/server/db';
import { accessLogDir, getFleetConfig, getStatus, getUsage } from '$lib/server/fleet';
import type { FleetUsage, StorageFleetSummary } from '$lib/types';

/**
 * Storage guardrails: how much room is left, what the janitor last reclaimed,
 * how big the visits table has become, and — new in fleet mode — per-project
 * image / volume / backup / log usage from `GET /_fleet/usage` plus the fleet's
 * warm/queue snapshot.
 *
 * The janitor log and usage report are read through the host mounts configured
 * in `config/fleet.json` (`janitorLog`, `usagePath`), so no extra mount is
 * needed. Everything here is read-only — this endpoint never deletes anything.
 */

// Below this, the page shows a red badge. The janitor acts at 8 GiB; this is the
// point where a human should look.
const HARD_FLOOR_BYTES = 12 * 1024 * 1024 * 1024;

const DEFAULT_JANITOR_LOG = '/host/root/var/log/docker-janitor.log';

function janitorLogPath(): string {
	return process.env.JANITOR_LOG || getFleetConfig().janitorLog || DEFAULT_JANITOR_LOG;
}

function tailLines(path: string, n: number): string[] {
	try {
		const text = fs.readFileSync(path, 'utf8');
		const lines = text.trimEnd().split('\n');
		return lines.slice(-n);
	} catch {
		return [];
	}
}

function parseReclaimed(lines: string[]): { timestamp: string; reclaimedBytes: number } | null {
	// "=== docker-janitor done, reclaimed 1.2GiB ==="
	for (let i = lines.length - 1; i >= 0; i--) {
		const m = lines[i].match(/^(\S+).*docker-janitor done, reclaimed ([\d.]+)([KMG]?)i?B/i);
		if (!m) continue;
		const value = parseFloat(m[2]);
		const unit = (m[3] || '').toUpperCase();
		const mult = unit === 'K' ? 1024 : unit === 'M' ? 1024 ** 2 : unit === 'G' ? 1024 ** 3 : 1;
		return { timestamp: m[1], reclaimedBytes: Math.round(value * mult) };
	}
	return null;
}

function errorMessage(err: unknown, fallback: string): string {
	return (err as Error)?.message ?? fallback;
}

export const GET: RequestHandler = async () => {
	try {
		const metrics = await getMetrics();
		// The root filesystem is the one whose free space matters here.
		const root = metrics.disk.find((d) => d.mount === '/') ?? metrics.disk[0];

		const logPath = janitorLogPath();
		const logLines = tailLines(logPath, 40);
		const last = parseReclaimed(logLines);

		const visits = getVisitStats();

		// Both upstream calls are optional: the fleet reports `available: false`
		// until the janitor has written a report, and a fleet outage must not take
		// the whole storage panel down.
		const [usageResult, statusResult] = await Promise.allSettled([getUsage(), getStatus()]);

		const usage: FleetUsage =
			usageResult.status === 'fulfilled'
				? usageResult.value
				: { available: false, reason: errorMessage(usageResult.reason, 'fleet usage unavailable') };

		const status = statusResult.status === 'fulfilled' ? statusResult.value : null;
		const fleet: StorageFleetSummary = {
			ok: status !== null,
			mode: status?.mode ?? null,
			warmCount: status?.warmCount ?? 0,
			maxWarmProjects: status?.maxWarmProjects ?? 0,
			queue: Array.isArray(status?.queue) ? (status?.queue as string[]) : [],
			builds: Array.isArray(status?.builds) ? (status?.builds as string[]) : [],
			availableMb: status?.memory?.availableMb ?? null,
			minFreeMb: status?.memory?.minFreeMb ?? null,
			error:
				statusResult.status === 'rejected'
					? errorMessage(statusResult.reason, 'fleet status unavailable')
					: null,
		};

		return json({
			disk: root
				? {
						mount: root.mount,
						sizeBytes: root.size,
						usedBytes: root.used,
						availableBytes: root.available,
						usedPercent: root.use,
					}
				: null,
			hardFloorBytes: HARD_FLOOR_BYTES,
			belowFloor: root ? root.available < HARD_FLOOR_BYTES : null,
			janitor: {
				logPath,
				present: logLines.length > 0,
				lastRun: last,
				recent: logLines.slice(-12),
			},
			usage,
			fleet,
			visits: {
				total: visits.total,
				oldestMs: visits.oldest,
				newestMs: visits.newest,
				retentionDays: Number(process.env.VISITS_RETENTION_DAYS || 0),
			},
			accessLogDir: accessLogDir(),
			timestamp: Date.now(),
		});
	} catch (err: any) {
		return json({ error: err?.message || 'storage failed' }, { status: 500 });
	}
};
