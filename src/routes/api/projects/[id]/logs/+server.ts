import type { RequestHandler } from './$types';
import { FleetError, getLogs } from '$lib/server/fleet';

/**
 * GET /api/projects/:slug/logs?tail=200[&download=1]
 *
 * Plain-text proxy for `GET /_fleet/projects/:slug/logs`. The token goes in the
 * header upstream, never in the URL the browser sees.
 */
export const GET: RequestHandler = async ({ params, url }) => {
	const rawTail = Number(url.searchParams.get('tail') ?? '200');
	const tail = Number.isFinite(rawTail) ? Math.min(Math.max(Math.trunc(rawTail), 1), 2000) : 200;
	const download = url.searchParams.get('download') === '1';

	try {
		const text = await getLogs(params.id, tail);
		const headers: Record<string, string> = {
			'Content-Type': 'text/plain; charset=utf-8',
			'Cache-Control': 'no-store',
			'X-Accel-Buffering': 'no',
		};
		if (download) {
			headers['Content-Disposition'] = `attachment; filename="${params.id}-last-${tail}.log"`;
		}
		return new Response(text, { status: 200, headers });
	} catch (err: unknown) {
		const status = err instanceof FleetError ? err.status : 502;
		const message = (err as Error)?.message ?? 'fleet logs unavailable';
		return new Response(`${message}\n`, {
			status: status === 404 ? 404 : 502,
			headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' },
		});
	}
};
