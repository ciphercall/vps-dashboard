import { json, error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { fetchProject } from '$lib/server/projects';

/**
 * GET /api/projects/:slug
 *
 * Fleet detail for one project: status plus the tail of its build log
 * (`lastLogs`). Unknown slugs 404; fleet outages fall back to the cached
 * registry entry with `stale: true` and an explanatory `error`.
 */
export const GET: RequestHandler = async ({ params }) => {
	const slug = params.id;
	try {
		const detail = await fetchProject(slug);
		if (!detail) throw error(404, `unknown project: ${slug}`);
		return json(detail);
	} catch (err: any) {
		if (err?.status === 404) throw err;
		return json(
			{
				source: 'fallback',
				stale: true,
				error: err?.message ?? 'project status failed',
				project: null,
				lastLogs: null,
			},
			{ status: 502 }
		);
	}
};
