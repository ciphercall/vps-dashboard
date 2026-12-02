import { redirect, json } from '@sveltejs/kit';
import type { Handle } from '@sveltejs/kit';
import {
	SESSION_COOKIE_NAME,
	verifySessionToken,
} from '$lib/server/auth';
import { startIngestScheduler } from '$lib/server/ingest';
import { startMaintenanceScheduler } from '$lib/server/maintenance';

declare global {
	namespace App {
		interface Locals {
			user?: { username: string };
		}
	}
}

const PUBLIC_PATHS = [
	'/login',
	'/api/auth/login',
	'/api/auth/logout',
	'/logout',
	'/healthz',
	'/api/healthz'
];

let ingestStarted = false;
function startIngestOnce(): void {
	if (ingestStarted) return;
	ingestStarted = true;
	try {
		startIngestScheduler(30000);
	} catch {
		// ignore
	}
}

let maintenanceStarted = false;
function startMaintenanceOnce(): void {
	if (maintenanceStarted) return;
	maintenanceStarted = true;
	try {
		startMaintenanceScheduler();
	} catch {
		// ignore
	}
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

/**
 * Reject cross-site state-changing requests.
 *
 * The dashboard sits behind Cloudflare Access, but CSRF is a browser-level
 * problem: any page could POST to `/api/projects/<slug>/teardown` and the
 * browser would attach the session cookie. Cookies are SameSite=Lax, which
 * already blocks cross-site POSTs, but this is defence in depth and also covers
 * a future None/SameSite change.
 *
 * A request with no `Origin` header is a non-browser client (curl, the health
 * checker, tests) and is allowed through — the session cookie check still
 * applies.
 */
function isSameOrigin(request: Request, url: URL): boolean {
	const origin = request.headers.get('origin');
	const fetchSite = request.headers.get('sec-fetch-site');
	if (fetchSite && fetchSite !== 'same-origin' && fetchSite !== 'none') {
		return false;
	}
	if (!origin) return true;
	try {
		return new URL(origin).host === (request.headers.get('host') ?? url.host);
	} catch {
		return false;
	}
}

export const handle: Handle = async ({ event, resolve }) => {
	startIngestOnce();
	startMaintenanceOnce();

	const path = event.url.pathname;

	if (path.startsWith('/_app') || path.startsWith('/favicon') || path.startsWith('/robots')) {
		return resolve(event);
	}

	if (!SAFE_METHODS.has(event.request.method) && !isSameOrigin(event.request, event.url)) {
		if (path.startsWith('/api')) {
			return json({ error: 'cross-origin request blocked' }, { status: 403 });
		}
		return new Response('Cross-origin request blocked', { status: 403 });
	}

	const isPublic = PUBLIC_PATHS.some((p) => path === p || path.startsWith(p + '/'));
	if (isPublic) {
		return resolve(event);
	}

	const token = event.cookies.get(SESSION_COOKIE_NAME);
	const session = verifySessionToken(token);
	if (!session) {
		if (path.startsWith('/api')) {
			return json({ error: 'unauthorized' }, { status: 401 });
		}
		throw redirect(302, '/login');
	}
	event.locals.user = { username: session.user };
	return resolve(event);
};
