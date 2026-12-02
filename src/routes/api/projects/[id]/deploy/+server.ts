import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runProjectAction } from '$lib/server/actions';

/** POST /api/projects/:slug/deploy -> fleet `POST /_fleet/projects/:slug/deploy` (202, async). */
export const POST: RequestHandler = async ({ params }) => {
	const result = await runProjectAction('deploy', params.id);
	return json(result.body, { status: result.status });
};
