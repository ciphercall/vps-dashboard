import { json, redirect } from '@sveltejs/kit';
import type { RequestHandler } from './$types';
import {
	SESSION_COOKIE_NAME,
	signSession,
	getAdminUser,
	verifyPassword,
} from '$lib/server/auth';

/**
 * The scheme the browser actually used. Cloudflare Tunnel / nginx terminate TLS
 * and forward `X-Forwarded-Proto: https`, while local dev and plain-HTTP
 * requests on the VPS reach this process as `http`.
 */
function requestProtocol(request: Request, url: URL): string {
	const forwarded = request.headers.get('x-forwarded-proto');
	if (forwarded) {
		const first = forwarded.split(',')[0].trim().toLowerCase();
		if (first) return first;
	}
	return url.protocol.replace(':', '').toLowerCase();
}

export const POST: RequestHandler = async ({ request, cookies, url }) => {
	try {
		let username = '';
		let password = '';
		const ct = request.headers.get('content-type') || '';
		if (ct.includes('application/json')) {
			const body = await request.json().catch(() => ({}));
			username = body?.username || body?.user || '';
			password = body?.password || '';
		} else {
			const form = await request.formData().catch(() => null);
			if (form) {
				username = String(form.get('username') || form.get('user') || '');
				password = String(form.get('password') || '');
			}
		}

		const adminUser = getAdminUser();
		if (username !== adminUser || !verifyPassword(password)) {
			return json({ ok: false, error: 'invalid credentials' }, { status: 401 });
		}

		const token = signSession(username);
		// `Secure` follows the request scheme instead of NODE_ENV: production is
		// served over HTTPS (Cloudflare Tunnel), so the cookie is Secure there,
		// while http://localhost dev and a plain-HTTP health probe still get a
		// cookie the browser will store.
		const secure = requestProtocol(request, url) === 'https';
		cookies.set(SESSION_COOKIE_NAME, token, {
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure,
			maxAge: 7 * 24 * 60 * 60
		});

		if (!ct.includes('application/json')) {
			throw redirect(303, '/');
		}
		return json({ ok: true, redirect: '/' });
	} catch (err: any) {
		if (err?.status === 303) throw err;
		return json({ error: err?.message || 'login failed' }, { status: 500 });
	}
};