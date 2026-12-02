import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runProjectAction } from '$lib/server/actions';

/**
 * POST /api/projects/:slug/reset-db -> fleet `POST /_fleet/projects/:slug/reset-db` (202, async).
 *
 * Destructive: the UI sends an `X-Confirm-Project: <slug>` header plus
 * `{ confirm: "<slug>" }` in the body. The dashboard only proxies the call.
 */
export const POST: RequestHandler = async ({ params }) => {
	const result = await runProjectAction('reset-db', params.id);
	return json(result.body, { status: result.status });
};
