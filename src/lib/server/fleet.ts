// Typed HTTP client for the on-demand-gatekeeper fleet API.
//
// One gatekeeper now fronts every registry entry (34 projects at the time of
// writing) on `FLEET_URL` (default http://127.0.0.1:8010). Everything the
// dashboard needs — registry, per-project status, queue, mutations, logs and
// the SSE stream — comes from here; there is no per-project gatekeeper left.
//
// Security: the admin token is sent only in the `X-Admin-Token` header. It is
// never appended to a query string, so it cannot leak into access logs,
// referrers or the SSE URL that ends up in the browser.

import fs from 'node:fs';
import path from 'node:path';
import type {
	FleetHealth,
	FleetProjectDetail,
	FleetProjectStatus,
	FleetRegistry,
	FleetStatus,
	FleetUsage,
	FleetUsageProject,
	FleetUsageTotals,
} from '../types.js';

export interface FleetConfig {
	baseUrl: string;
	adminTokenFile: string;
	registryPath: string;
	usagePath: string;
	janitorLog: string;
	accessLogDir: string;
}

const DEFAULT_CONFIG: FleetConfig = {
	baseUrl: 'http://127.0.0.1:8010',
	adminTokenFile: '/opt/fleet/secrets/admin-token',
	registryPath: '/host/github/on-demand-gatekeeper/config/projects',
	usagePath: '/opt/fleet/state/usage.json',
	janitorLog: '/host/root/var/log/docker-janitor.log',
	accessLogDir: '/opt/fleet/logs/access',
};

/**
 * The host keeps fleet state under `/opt/fleet`; the dashboard container mounts
 * that directory at `/host/fleet`. A human writes the host path into
 * `config/fleet.json`, so every read tries the host path first and the
 * container mount second (and vice versa for a config written inside the
 * container).
 */
const FLEET_HOST_ROOT = '/opt/fleet';
const FLEET_CONTAINER_ROOT = '/host/fleet';

/** Read timeouts. Mutations can legitimately spend minutes building an image. */
export const TIMEOUTS = {
	health: 5_000,
	registry: 10_000,
	status: 10_000,
	project: 10_000,
	logs: 15_000,
	usage: 15_000,
	resetDb: 300_000,
	deploy: 300_000,
	redeploy: 300_000,
	teardown: 120_000,
} as const;

export class FleetError extends Error {
	readonly status: number;
	readonly code: string;

	constructor(message: string, opts: { status?: number; code?: string } = {}) {
		super(message);
		this.name = 'FleetError';
		this.status = opts.status ?? 502;
		this.code = opts.code ?? 'fleet_error';
	}
}

function resolveFromCwd(p: string): string {
	return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

/**
 * Host path and container path for the same fleet file/directory, host path
 * first. Non-fleet paths resolve to themselves.
 */
export function fleetPathCandidates(p: string): string[] {
	const out: string[] = [];
	const add = (value: string) => {
		const resolved = resolveFromCwd(value);
		if (!out.includes(resolved)) out.push(resolved);
	};
	add(p);
	if (p === FLEET_HOST_ROOT || p.startsWith(`${FLEET_HOST_ROOT}/`)) {
		add(`${FLEET_CONTAINER_ROOT}${p.slice(FLEET_HOST_ROOT.length)}`);
	}
	if (p === FLEET_CONTAINER_ROOT || p.startsWith(`${FLEET_CONTAINER_ROOT}/`)) {
		add(`${FLEET_HOST_ROOT}${p.slice(FLEET_CONTAINER_ROOT.length)}`);
	}
	return out;
}

/** First candidate path that exists, else the configured path. */
export function resolveFleetPath(p: string): string {
	for (const candidate of fleetPathCandidates(p)) {
		try {
			fs.statSync(candidate);
			return candidate;
		} catch {
			/* try the next spelling */
		}
	}
	return resolveFromCwd(p);
}

export function fleetConfigPath(): string {
	return resolveFromCwd(process.env.FLEET_CONFIG || path.join('config', 'fleet.json'));
}

let configCache: { data: FleetConfig; mtime: number } | null = null;

function readConfigFile(): Partial<FleetConfig> {
	const p = fleetConfigPath();
	let mtime = 0;
	try {
		mtime = fs.statSync(p).mtimeMs;
	} catch {
		return {};
	}
	if (configCache && configCache.mtime === mtime) return configCache.data;
	let raw: Record<string, unknown> = {};
	try {
		const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
		if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
			raw = parsed as Record<string, unknown>;
		}
	} catch {
		raw = {};
	}
	const data: FleetConfig = {
		baseUrl: typeof raw.baseUrl === 'string' ? raw.baseUrl : DEFAULT_CONFIG.baseUrl,
		adminTokenFile:
			typeof raw.adminTokenFile === 'string' ? raw.adminTokenFile : DEFAULT_CONFIG.adminTokenFile,
		registryPath: typeof raw.registryPath === 'string' ? raw.registryPath : DEFAULT_CONFIG.registryPath,
		usagePath: typeof raw.usagePath === 'string' ? raw.usagePath : DEFAULT_CONFIG.usagePath,
		janitorLog: typeof raw.janitorLog === 'string' ? raw.janitorLog : DEFAULT_CONFIG.janitorLog,
		accessLogDir: typeof raw.accessLogDir === 'string' ? raw.accessLogDir : DEFAULT_CONFIG.accessLogDir,
	};
	configCache = { data, mtime };
	return data;
}

/**
 * Effective fleet config: `config/fleet.json` (or `$FLEET_CONFIG`) with the
 * `FLEET_*` environment variables layered on top.
 */
export function getFleetConfig(): FleetConfig {
	const file = readConfigFile();
	const cfg: FleetConfig = { ...DEFAULT_CONFIG, ...file };

	const url = process.env.FLEET_URL?.trim();
	if (url) cfg.baseUrl = url;
	const tokenFile = process.env.FLEET_ADMIN_TOKEN_FILE?.trim();
	if (tokenFile) cfg.adminTokenFile = tokenFile;
	const registryPath = process.env.FLEET_REGISTRY_PATH?.trim();
	if (registryPath) cfg.registryPath = registryPath;
	const usagePath = process.env.FLEET_USAGE_PATH?.trim();
	if (usagePath) cfg.usagePath = usagePath;
	const accessLogDir = process.env.FLEET_ACCESS_LOG_DIR?.trim();
	if (accessLogDir) cfg.accessLogDir = accessLogDir;
	const janitorLog = process.env.JANITOR_LOG?.trim();
	if (janitorLog) cfg.janitorLog = janitorLog;

	cfg.baseUrl = cfg.baseUrl.replace(/\/+$/, '');
	return cfg;
}

/**
 * Candidate token files. `config/fleet.json` carries the *host* path
 * (`/opt/fleet/secrets/admin-token`) because that is where a human looks, while
 * the container sees the same directory under the `/opt/fleet:/host/fleet` mount.
 * Try both so a single config works in dev and in the container.
 */
function tokenFileCandidates(cfg: FleetConfig): string[] {
	const candidates = [
		process.env.FLEET_ADMIN_TOKEN_FILE?.trim(),
		...fleetPathCandidates(cfg.adminTokenFile),
		path.join(process.cwd(), 'secrets', 'admin-token'),
	].filter((p): p is string => Boolean(p && p.trim()));

	return [...new Set(candidates)];
}

let tokenCache: { value: string | null; path: string | null; mtime: number } | null = null;

/**
 * Admin token from `FLEET_ADMIN_TOKEN` or the first readable token file.
 * Returns `null` when neither is configured — public endpoints still work and
 * callers surface a clear "token not configured" message.
 */
export function getAdminToken(): string | null {
	const direct = process.env.FLEET_ADMIN_TOKEN?.trim();
	if (direct) return direct;

	const cfg = getFleetConfig();
	for (const candidate of tokenFileCandidates(cfg)) {
		const file = resolveFromCwd(candidate);
		let mtime = 0;
		try {
			mtime = fs.statSync(file).mtimeMs;
		} catch {
			continue;
		}
		if (tokenCache && tokenCache.path === file && tokenCache.mtime === mtime) {
			if (tokenCache.value) return tokenCache.value;
			continue;
		}
		let value: string | null = null;
		try {
			const text = fs.readFileSync(file, 'utf8').trim();
			value = text || null;
		} catch {
			value = null;
		}
		tokenCache = { value, path: file, mtime };
		if (value) return value;
	}
	return null;
}

export function hasAdminToken(): boolean {
	return getAdminToken() !== null;
}

/**
 * Access-log path the fleet writes for a project: one stable JSON-lines file per
 * slug under `accessLogDir` (`/opt/fleet/logs/access/<slug>.log` on the host,
 * `/host/fleet/logs/access/<slug>.log` in the container).
 */
export function accessLogPath(slug: string): string {
	const dir = resolveFleetPath(getFleetConfig().accessLogDir).replace(/[\\/]+$/, '');
	return `${dir}/${slug}.log`;
}

/** Directory the visitor tailer reads, resolved for this machine. */
export function accessLogDir(): string {
	return resolveFleetPath(getFleetConfig().accessLogDir);
}

export function apiBaseUrl(): string {
	return getFleetConfig().baseUrl;
}

interface RequestOptions {
	method?: 'GET' | 'POST';
	timeoutMs?: number;
	/** `false` for the public endpoints (`/_fleet/healthz`, `/_fleet/registry`). */
	auth?: boolean;
	accept?: string;
	signal?: AbortSignal;
	body?: string;
	headers?: Record<string, string>;
}

async function fleetFetch(pathname: string, opts: RequestOptions = {}): Promise<Response> {
	const { baseUrl } = getFleetConfig();
	const url = `${baseUrl}${pathname.startsWith('/') ? pathname : `/${pathname}`}`;
	const headers: Record<string, string> = {
		Accept: opts.accept ?? 'application/json',
		...(opts.headers ?? {}),
	};

	if (opts.auth !== false) {
		const token = getAdminToken();
		if (!token) {
			throw new FleetError(
				'Fleet admin token not configured (set FLEET_ADMIN_TOKEN or FLEET_ADMIN_TOKEN_FILE)',
				{ status: 500, code: 'no_token' }
			);
		}
		headers['X-Admin-Token'] = token;
	}

	const controller = new AbortController();
	const timeoutMs = opts.timeoutMs ?? TIMEOUTS.status;
	const timer = setTimeout(() => controller.abort(), timeoutMs);
	const onAbort = () => controller.abort();
	if (opts.signal) {
		if (opts.signal.aborted) controller.abort();
		else opts.signal.addEventListener('abort', onAbort, { once: true });
	}

	try {
		return await fetch(url, {
			method: opts.method ?? 'GET',
			headers,
			body: opts.body,
			signal: controller.signal,
		});
	} catch (err: unknown) {
		if ((err as Error)?.name === 'AbortError') {
			if (opts.signal?.aborted) {
				throw new FleetError('request cancelled', { status: 499, code: 'cancelled' });
			}
			throw new FleetError(`fleet request timed out after ${timeoutMs}ms (${pathname})`, {
				status: 504,
				code: 'timeout',
			});
		}
		throw new FleetError(
			`fleet unreachable at ${baseUrl}: ${(err as Error)?.message ?? 'network error'}`,
			{ status: 502, code: 'unreachable' }
		);
	} finally {
		clearTimeout(timer);
		if (opts.signal) opts.signal.removeEventListener('abort', onAbort);
	}
}

async function readBody(res: Response): Promise<unknown> {
	const text = await res.text().catch(() => '');
	if (!text) return null;
	try {
		return JSON.parse(text);
	} catch {
		return text;
	}
}

function describeFailure(res: Response, data: unknown): string {
	if (data && typeof data === 'object') {
		const record = data as Record<string, unknown>;
		const msg = record.error ?? record.message ?? record.reason;
		if (typeof msg === 'string' && msg.trim()) return msg;
	}
	if (typeof data === 'string' && data.trim()) return data.slice(0, 300);
	return `fleet responded HTTP ${res.status}`;
}

function statusFor(res: Response): number {
	// Upstream 4xx (not found / bad request / conflict) is meaningful to the UI;
	// upstream 5xx is reported as a bad gateway because we are the proxy.
	return res.status >= 500 ? 502 : res.status;
}

async function getJson<T>(pathname: string, opts: RequestOptions = {}): Promise<T> {
	const res = await fleetFetch(pathname, opts);
	const data = await readBody(res);
	if (!res.ok) {
		throw new FleetError(describeFailure(res, data), {
			status: statusFor(res),
			code: `http_${res.status}`,
		});
	}
	return (data ?? {}) as T;
}

export interface FleetMutationResult {
	/** Upstream status: 202 for async deploy/redeploy/reset-db, 200 for teardown. */
	status: number;
	project: FleetProjectStatus | null;
	data: unknown;
}

async function mutate(slug: string, action: string, timeoutMs: number): Promise<FleetMutationResult> {
	const res = await fleetFetch(`/_fleet/projects/${encodeURIComponent(slug)}/${action}`, {
		method: 'POST',
		timeoutMs,
		headers: { 'Content-Type': 'application/json' },
		body: '{}',
	});
	const data = await readBody(res);
	if (!res.ok) {
		throw new FleetError(describeFailure(res, data), {
			status: statusFor(res),
			code: `http_${res.status}`,
		});
	}
	const project =
		data && typeof data === 'object'
			? (((data as Record<string, unknown>).project as FleetProjectStatus | undefined) ??
				((data as Record<string, unknown>).slug ? (data as FleetProjectStatus) : null))
			: null;
	return { status: res.status, project, data };
}

// ---------------------------------------------------------------------------
// Public endpoints
// ---------------------------------------------------------------------------

export function getHealth(timeoutMs = TIMEOUTS.health): Promise<FleetHealth> {
	return getJson<FleetHealth>('/_fleet/healthz', { auth: false, timeoutMs });
}

export function getRegistry(timeoutMs = TIMEOUTS.registry): Promise<FleetRegistry> {
	return getJson<FleetRegistry>('/_fleet/registry', { auth: false, timeoutMs });
}

// ---------------------------------------------------------------------------
// Token-protected endpoints
// ---------------------------------------------------------------------------

export function getStatus(timeoutMs = TIMEOUTS.status): Promise<FleetStatus> {
	return getJson<FleetStatus>('/_fleet/status', { timeoutMs });
}

export function getProject(slug: string, timeoutMs = TIMEOUTS.project): Promise<FleetProjectDetail> {
	return getJson<FleetProjectDetail>(`/_fleet/projects/${encodeURIComponent(slug)}`, { timeoutMs });
}

export function deploy(slug: string): Promise<FleetMutationResult> {
	return mutate(slug, 'deploy', TIMEOUTS.deploy);
}

export function redeploy(slug: string): Promise<FleetMutationResult> {
	return mutate(slug, 'redeploy', TIMEOUTS.redeploy);
}

export function teardown(slug: string): Promise<FleetMutationResult> {
	return mutate(slug, 'teardown', TIMEOUTS.teardown);
}

export function resetDb(slug: string): Promise<FleetMutationResult> {
	return mutate(slug, 'reset-db', TIMEOUTS.resetDb);
}

export async function getLogs(slug: string, tail = 200, timeoutMs = TIMEOUTS.logs): Promise<string> {
	const clamp = Math.min(Math.max(Math.trunc(tail) || 200, 1), 2000);
	const res = await fleetFetch(
		`/_fleet/projects/${encodeURIComponent(slug)}/logs?tail=${clamp}`,
		{ timeoutMs, accept: 'text/plain' }
	);
	const text = await res.text().catch(() => '');
	if (!res.ok) throw new FleetError(describeFailure(res, text) || 'fleet logs unavailable', {
		status: statusFor(res),
		code: `http_${res.status}`,
	});
	return text;
}

/**
 * Janitor usage report (`GET /_fleet/usage`). The endpoint returns
 * `{available:false}` until the janitor has written its first report, so a
 * failed call falls back to reading `usagePath` directly — that keeps the
 * storage panel populated while the fleet process is restarting.
 */
export async function getUsage(timeoutMs = TIMEOUTS.usage): Promise<FleetUsage> {
	let apiError: string | null = null;
	try {
		const data = await getJson<FleetUsage>('/_fleet/usage', { timeoutMs });
		if (data && typeof data === 'object' && 'available' in data) return data;
		apiError = 'unexpected /_fleet/usage payload';
	} catch (err: unknown) {
		apiError = (err as Error)?.message ?? 'fleet usage unavailable';
	}

	const fromFile = readUsageFile();
	if (fromFile) {
		if (fromFile.available) return fromFile;
		return { available: false, reason: fromFile.reason ?? apiError ?? 'usage report not generated yet' };
	}
	return { available: false, reason: apiError ?? 'usage report not generated yet' };
}

function readUsageFile(): FleetUsage | null {
	const file = resolveFleetPath(getFleetConfig().usagePath);
	let parsed: unknown;
	try {
		parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
	} catch {
		return null;
	}
	if (!parsed || typeof parsed !== 'object') return null;
	const record = parsed as Record<string, unknown>;
	if (record.available === false) {
		return { available: false, reason: typeof record.reason === 'string' ? record.reason : undefined };
	}
	if (!Array.isArray(record.projects)) return null;
	return {
		available: true,
		generatedAt: (record.generatedAt ?? record.generated_at ?? null) as number | string | null,
		projects: record.projects as FleetUsageProject[],
		totals: (record.totals ?? undefined) as FleetUsageTotals | undefined,
	};
}

/**
 * Upstream SSE URL. The admin token is *not* part of this URL — the proxy adds
 * the `X-Admin-Token` header when it opens the stream.
 */
export function eventsUrl(slug: string): string {
	const { baseUrl } = getFleetConfig();
	return `${baseUrl}/_fleet/projects/${encodeURIComponent(slug)}/events`;
}

/**
 * Open the upstream event stream for one project. The caller owns the returned
 * `Response` (and therefore the socket) and must forward `response.body`
 * unchanged — `/api/projects/[id]/events` does exactly that.
 */
export async function projectEvents(slug: string, signal?: AbortSignal): Promise<Response> {
	const token = getAdminToken();
	if (!token) {
		throw new FleetError(
			'Fleet admin token not configured (set FLEET_ADMIN_TOKEN or FLEET_ADMIN_TOKEN_FILE)',
			{ status: 500, code: 'no_token' }
		);
	}
	const { baseUrl } = getFleetConfig();
	const url = eventsUrl(slug);
	const controller = new AbortController();
	if (signal) {
		if (signal.aborted) controller.abort();
		else signal.addEventListener('abort', () => controller.abort(), { once: true });
	}
	try {
		const res = await fetch(url, {
			headers: { Accept: 'text/event-stream', 'X-Admin-Token': token },
			signal: controller.signal,
		});
		if (!res.ok) {
			const text = await res.text().catch(() => '');
			throw new FleetError(text?.slice(0, 300) || `fleet events responded HTTP ${res.status}`, {
				status: statusFor(res),
				code: `http_${res.status}`,
			});
		}
		return res;
	} catch (err: unknown) {
		if (err instanceof FleetError) throw err;
		throw new FleetError(`fleet events unreachable at ${baseUrl}`, {
			status: 502,
			code: 'unreachable',
		});
	}
}

/** Back-compat alias for `projectEvents`. */
export const openEvents = projectEvents;

export default {
	getFleetConfig,
	fleetConfigPath,
	getAdminToken,
	hasAdminToken,
	accessLogPath,
	accessLogDir,
	apiBaseUrl,
	resolveFleetPath,
	fleetPathCandidates,
	getHealth,
	getRegistry,
	getStatus,
	getProject,
	deploy,
	redeploy,
	teardown,
	resetDb,
	getLogs,
	getUsage,
	eventsUrl,
	projectEvents,
	openEvents,
	FleetError,
	TIMEOUTS,
};
