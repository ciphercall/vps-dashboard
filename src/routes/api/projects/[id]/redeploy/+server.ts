import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runProjectAction } from '$lib/server/actions';

/** POST /api/projects/:slug/redeploy -> fleet `POST /_fleet/projects/:slug/redeploy` (202, async). */
export const POST: RequestHandler = async ({ params }) => {
	const result = await runProjectAction('redeploy', params.id);
	return json(result.body, { status: result.status });
};
