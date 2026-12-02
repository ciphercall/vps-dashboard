import { error } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import { FleetError, projectEvents } from '$lib/server/fleet';

/**
 * GET /api/projects/:slug/events
 *
 * Server-sent-events proxy for the fleet's per-project stream
 * (`GET /_fleet/projects/:slug/events`, `event: state`). The admin token is
 * added as an `X-Admin-Token` header when the upstream request is opened, so it
 * never appears in the browser-visible URL. `X-Accel-Buffering: no` keeps
 * nginx/Cloudflare from buffering the frames.
 */
export const GET: RequestHandler = async ({ params, request }) => {
	try {
		const upstream = await projectEvents(params.id, request.signal);
		if (!upstream.body) {
			throw error(502, 'fleet event stream returned no body');
		}
		return new Response(upstream.body, {
			status: 200,
			headers: {
				'Content-Type': 'text/event-stream; charset=utf-8',
				'Cache-Control': 'no-cache, no-transform',
				Connection: 'keep-alive',
				'X-Accel-Buffering': 'no',
			},
		});
	} catch (err: unknown) {
		if (err instanceof FleetError) {
			throw error(err.status === 404 ? 404 : 502, err.message);
		}
		throw err;
	}
};
