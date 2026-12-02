import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { fetchProjects } from '$lib/server/projects';

/**
 * GET /api/projects
 *
 * Every registry entry (34 and counting) merged with its live fleet status,
 * grouped client-side by tier. `source: "fallback"` + `stale: true` means the
 * fleet API was unreachable and `config/projects.json` was used instead.
 */
export const GET: RequestHandler = async ({ url }) => {
	const force = url.searchParams.get('force') === '1';
	try {
		const snapshot = await fetchProjects(force);
		return json(snapshot);
	} catch (err: unknown) {
		return json(
			{
				source: 'fallback',
				stale: true,
				statusOk: false,
				error: (err as Error)?.message ?? 'projects failed',
				projects: [],
				timestamp: Date.now(),
			},
			{ status: 502 }
		);
	}
};
