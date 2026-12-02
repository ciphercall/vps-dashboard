import { json } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { runProjectAction } from '$lib/server/actions';

/**
 * POST /api/projects/:slug/teardown -> fleet `POST /_fleet/projects/:slug/teardown` (200).
 *
 * Destructive: the UI sends an `X-Confirm-Project: <slug>` header plus
 * `{ confirm: "<slug>" }` in the body. The dashboard deliberately does not
 * interpret them — it only proxies the call — but the header keeps the action
 * impossible to trigger with a stray same-origin form post.
 */
export const POST: RequestHandler = async ({ params }) => {
	const result = await runProjectAction('teardown', params.id);
	return json(result.body, { status: result.status });
};
