import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { getHealth, getStatus } from '$lib/server/fleet';
import { fetchProjects } from '$lib/server/projects';
import type { FleetSummaryPayload, Project } from '$lib/types';

interface Settled<T> {
	value: T | null;
	error: string | null;
}

async function settle<T>(promise: Promise<T>): Promise<Settled<T>> {
	try {
		return { value: await promise, error: null };
	} catch (err: unknown) {
		return { value: null, error: (err as Error)?.message ?? String(err) };
	}
}

function countBy(projects: Project[]): {
	total: number;
	byTier: Record<string, number>;
	byState: Record<string, number>;
} {
	const byTier: Record<string, number> = {};
	const byState: Record<string, number> = {};
	for (const p of projects) {
		byTier[p.tier] = (byTier[p.tier] ?? 0) + 1;
		byState[p.state] = (byState[p.state] ?? 0) + 1;
	}
	return { total: projects.length, byTier, byState };
}

/**
 * GET /api/fleet
 *
 * Fleet-wide summary for the dashboard header: warm capacity, queue, active
 * builds, RAM headroom and per-tier/per-state counts. When the fleet API is
 * unreachable the endpoint still answers 200 with `ok: false` so the page can
 * render the stale-config banner instead of an empty screen.
 */
export const GET: RequestHandler = async () => {
	const [health, status, snapshot] = await Promise.all([
		settle(getHealth()),
		settle(getStatus()),
		fetchProjects(),
	]);

	const errors: string[] = [];
	if (health.error) errors.push(`health: ${health.error}`);
	if (status.error) errors.push(`status: ${status.error}`);

	const payload: FleetSummaryPayload = {
		ok: Boolean(health.value?.ok) && status.value !== null,
		source: snapshot.source,
		mode: status.value?.mode ?? health.value?.mode ?? null,
		port: status.value?.port ?? null,
		uptimeMs: status.value?.uptimeMs ?? health.value?.uptimeMs ?? null,
		warmCount: status.value?.warmCount ?? 0,
		maxWarmProjects: status.value?.maxWarmProjects ?? 0,
		queue: Array.isArray(status.value?.queue) ? (status.value?.queue as string[]) : [],
		builds: Array.isArray(status.value?.builds) ? (status.value?.builds as string[]) : [],
		memory: status.value?.memory ?? null,
		limits: status.value?.limits ?? null,
		counts: countBy(snapshot.projects),
		error: errors.length ? errors.join('; ') : (snapshot.error ?? null),
		timestamp: Date.now(),
	};

	// Fleet health is diagnostic, not fatal: the page keeps polling either way.
	return json(payload);
};
