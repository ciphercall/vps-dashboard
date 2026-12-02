// Project list assembly.
//
// The fleet registry (`GET /_fleet/registry`) is the single source of truth and
// the fleet status (`GET /_fleet/status`) supplies live state. `config/projects.json`
// is kept only as a stale fallback for when the fleet API cannot be reached —
// the UI marks it as such.

import fs from 'node:fs';
import path from 'node:path';
import type {
	Project,
	ProjectDetailResponse,
	ProjectTier,
	ProjectsResponse,
	RegistryProject,
	FleetProjectStatus,
	ProjectResources,
	ProjectRoute,
} from '../types.js';
import {
	FleetError,
	accessLogPath,
	getProject as fleetGetProject,
	getRegistry,
	getStatus,
} from './fleet.js';

/** Short cache so the page's 10 s poll costs at most a handful of upstream calls. */
const CACHE_TTL_MS = 3_000;

let cache: { data: ProjectsResponse; ts: number } | null = null;
let inflight: Promise<ProjectsResponse> | null = null;

export function legacyConfigPath(): string {
	const p = process.env.PROJECTS_CONFIG || path.join('config', 'projects.json');
	return path.isAbsolute(p) ? p : path.resolve(process.cwd(), p);
}

function normalizeTier(value: unknown): ProjectTier {
	const tier = String(value ?? '').toLowerCase();
	if (tier === 'live' || tier === 'demo' || tier === 'showcase') return tier;
	return 'live';
}

function toNumberOrNull(value: unknown): number | null {
	if (value === null || value === undefined || value === '') return null;
	const n = typeof value === 'number' ? value : Number(value);
	return Number.isFinite(n) ? n : null;
}

function toStringOrNull(value: unknown): string | null {
	if (value === null || value === undefined) return null;
	const s = String(value);
	return s.length ? s : null;
}

function toBoolOrNull(value: unknown): boolean | null {
	if (value === null || value === undefined) return null;
	if (typeof value === 'boolean') return value;
	if (typeof value === 'string') {
		const s = value.toLowerCase();
		if (s === 'true' || s === 'ready') return true;
		if (s === 'false' || s === 'pending') return false;
	}
	return null;
}

function normalizeResources(value: unknown): ProjectResources {
	const r = (value ?? {}) as Record<string, unknown>;
	return {
		memoryMb: toNumberOrNull(r.memoryMb ?? r.memory_mb) ?? 0,
		cpus: toNumberOrNull(r.cpus ?? r.cpu) ?? 0,
	};
}

function normalizeRoutes(value: unknown): ProjectRoute[] {
	if (!Array.isArray(value)) return [];
	return value
		.map((entry) => {
			const r = (entry ?? {}) as Record<string, unknown>;
			const hostname = String(r.hostname ?? '').trim();
			const upstreamPort = toNumberOrNull(r.upstreamPort ?? r.upstream_port);
			if (!hostname && upstreamPort === null) return null;
			return { hostname, upstreamPort: upstreamPort ?? 0 };
		})
		.filter((r): r is ProjectRoute => r !== null);
}

function normalizeHostnames(value: unknown, publicUrl: string | null): string[] {
	if (Array.isArray(value)) {
		const list = value.map((h) => String(h).trim()).filter(Boolean);
		if (list.length) return list;
	}
	if (publicUrl) {
		try {
			return [new URL(publicUrl).hostname];
		} catch {
			/* not a URL */
		}
	}
	return [];
}

function normalizePublicUrl(value: unknown): string | null {
	const raw = toStringOrNull(value);
	if (!raw) return null;
	return raw;
}

/** Merge one registry entry with its (optional) live status. */
function mergeProject(
	registry: RegistryProject | null,
	status: FleetProjectStatus | null,
	slug: string
): Project {
	const base = registry ?? status;
	const src: Partial<FleetProjectStatus> = { ...(registry ?? {}), ...(status ?? {}) };
	const tier = normalizeTier(src.tier ?? base?.tier);
	const publicUrl = normalizePublicUrl(src.publicUrl ?? base?.publicUrl ?? null);
	const registrySources = Array.isArray(src.logSources)
		? src.logSources.map((entry) => String(entry).trim()).filter(Boolean)
		: [];
	return {
		id: slug,
		slug,
		name: String(src.name ?? base?.name ?? slug),
		tier,
		enabled: src.enabled ?? base?.enabled ?? true,
		pinned: src.pinned ?? base?.pinned ?? tier === 'live',
		showcase: Boolean(src.showcase ?? base?.showcase ?? tier === 'showcase'),
		hostnames: normalizeHostnames(src.hostnames ?? base?.hostnames, publicUrl),
		publicUrl,
		routes: normalizeRoutes(src.routes ?? base?.routes),
		state: String(src.state ?? base?.state ?? 'unknown'),
		message: toStringOrNull(src.message) ?? null,
		resources: normalizeResources(src.resources ?? base?.resources),
		database: {
			mode: String((src.database ?? base?.database)?.mode ?? 'unknown'),
			engine: toStringOrNull((src.database ?? base?.database)?.engine) ?? null,
			name: toStringOrNull((src.database ?? base?.database)?.name) ?? null,
		},
		estimatedBuildSeconds: toNumberOrNull(
			src.estimatedBuildSeconds ?? base?.estimatedBuildSeconds ?? null
		),
		idleTimeoutMs: toNumberOrNull(src.idleTimeoutMs ?? base?.idleTimeoutMs ?? null),
		queuePosition: toNumberOrNull(src.queuePosition),
		readyAt: src.readyAt ?? null,
		lastReadyAt: src.lastReadyAt ?? null,
		lastRequestAt: src.lastRequestAt ?? null,
		lastProvisionedAt: src.lastProvisionedAt ?? null,
		lastBuildSha: toStringOrNull(src.lastBuildSha),
		currentImageTag: toStringOrNull(src.currentImageTag),
		previousImageTag: toStringOrNull(src.previousImageTag),
		lastError: toStringOrNull(src.lastError),
		dbReady: toBoolOrNull(src.dbReady),
		dbSeeded: toBoolOrNull(src.dbSeeded),
		healthUrl: null,
		// The fleet writes one JSON line per request to a stable per-slug path.
		// A registry `logSources` entry wins when the fleet eventually exposes one.
		logSources: registrySources.length ? registrySources : [accessLogPath(slug)],
		source: 'fleet',
	};
}

function slugOf(entry: { slug?: unknown; id?: unknown; name?: unknown } | null | undefined): string {
	if (!entry) return '';
	return String(entry.slug ?? entry.id ?? entry.name ?? '').trim();
}

// ---------------------------------------------------------------------------
// Stale fallback (config/projects.json)
// ---------------------------------------------------------------------------

/** Read + normalise the legacy `config/projects.json`. Never throws. */
export function readLegacyProjects(): Project[] {
	const p = legacyConfigPath();
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(p, 'utf8'));
	} catch {
		return [];
	}
	const list: unknown[] = Array.isArray(raw)
		? raw
		: Array.isArray((raw as { projects?: unknown[] })?.projects)
			? ((raw as { projects: unknown[] }).projects as unknown[])
			: [];

	const seen = new Set<string>();
	const projects: Project[] = [];
	for (const entry of list) {
		const e = (entry ?? {}) as Record<string, unknown>;
		const slug = slugOf(e);
		if (!slug || seen.has(slug)) continue;
		seen.add(slug);
		const publicUrl = normalizePublicUrl(e.publicUrl ?? e.public_url ?? null);
		const tier = normalizeTier(e.tier);
		const rawSources = e.logSources ?? e.log_sources;
		const legacySources = Array.isArray(rawSources)
			? rawSources.map((x) => String(x)).filter(Boolean)
			: [];
		projects.push({
			id: slug,
			slug,
			name: String(e.name ?? slug),
			tier,
			enabled: e.enabled === undefined ? true : Boolean(e.enabled),
			pinned: e.pinned === undefined ? tier === 'live' : Boolean(e.pinned),
			showcase: Boolean(e.showcase ?? tier === 'showcase'),
			hostnames: normalizeHostnames(e.hostnames, publicUrl),
			publicUrl,
			routes: normalizeRoutes(e.routes),
			state: String(e.state ?? 'unknown'),
			message: toStringOrNull(e.message) ?? 'stale fallback entry (fleet unreachable)',
			resources: normalizeResources(e.resources),
			database: {
				mode: String((e.database as Record<string, unknown> | undefined)?.mode ?? 'unknown'),
			},
			estimatedBuildSeconds: toNumberOrNull(e.estimatedBuildSeconds),
			idleTimeoutMs: toNumberOrNull(e.idleTimeoutMs),
			queuePosition: null,
			readyAt: null,
			lastReadyAt: null,
			lastRequestAt: null,
			lastProvisionedAt: null,
			lastBuildSha: null,
			currentImageTag: null,
			previousImageTag: null,
			lastError: null,
			dbReady: null,
			dbSeeded: null,
			healthUrl: toStringOrNull(e.healthUrl ?? e.health_url ?? null),
			// The fleet writes one JSON line per request to a stable per-slug path;
			// prefer those over whatever the stale file still points at.
			logSources: [accessLogPath(slug), ...legacySources.filter((s) => s !== accessLogPath(slug))],
			source: 'fallback',
		});
	}
	return projects;
}

function fallbackResponse(error: string): ProjectsResponse {
	const projects = readLegacyProjects();
	return {
		source: 'fallback',
		stale: true,
		version: null,
		generatedAt: null,
		error,
		statusOk: false,
		projects,
		timestamp: Date.now(),
	};
}

async function refresh(): Promise<ProjectsResponse> {
	const [registryResult, statusResult] = await Promise.allSettled([getRegistry(), getStatus()]);

	if (registryResult.status === 'rejected') {
		const reason = registryResult.reason;
		const message =
			reason instanceof FleetError ? reason.message : ((reason as Error)?.message ?? 'fleet unreachable');
		return fallbackResponse(message);
	}

	const registry = registryResult.value;
	const registryProjects = Array.isArray(registry?.projects) ? registry.projects : [];

	let statusProjects: FleetProjectStatus[] = [];
	let statusOk = false;
	let statusError: string | null = null;
	if (statusResult.status === 'fulfilled') {
		statusOk = true;
		statusProjects = Array.isArray(statusResult.value?.projects) ? statusResult.value.projects : [];
	} else {
		const reason = statusResult.reason;
		statusError =
			reason instanceof FleetError
				? reason.message
				: ((reason as Error)?.message ?? 'fleet status unavailable');
	}

	const byslug = new Map<string, FleetProjectStatus>();
	for (const entry of statusProjects) {
		const slug = slugOf(entry);
		if (slug) byslug.set(slug, entry);
	}

	const seen = new Set<string>();
	const projects: Project[] = [];
	for (const entry of registryProjects) {
		const slug = slugOf(entry);
		if (!slug || seen.has(slug)) continue;
		seen.add(slug);
		projects.push(mergeProject(entry, byslug.get(slug) ?? null, slug));
	}
	// A project can exist in status but not in the registry while the registry
	// file is being rewritten; surface it rather than dropping it silently.
	for (const [slug, entry] of byslug) {
		if (seen.has(slug)) continue;
		seen.add(slug);
		projects.push(mergeProject(null, entry, slug));
	}

	projects.sort((a, b) => a.name.localeCompare(b.name));

	return {
		source: 'fleet',
		stale: false,
		version: registry.version ?? null,
		generatedAt: registry.generatedAt ?? null,
		error: statusError,
		statusOk,
		projects,
		timestamp: Date.now(),
	};
}

/** Registry + status, cached for a few seconds and de-duplicated while in flight. */
export async function fetchProjects(force = false): Promise<ProjectsResponse> {
	const now = Date.now();
	if (!force && cache && now - cache.ts < CACHE_TTL_MS) return cache.data;
	if (inflight) return inflight;

	const pending = refresh().then(
		(data) => {
			// Fallback payloads are cheap; still cache them briefly so a dead fleet
			// does not turn every poll into a connection attempt.
			cache = { data, ts: Date.now() };
			inflight = null;
			return data;
		},
		(err) => {
			inflight = null;
			throw err;
		}
	);
	inflight = pending;
	return pending;
}

/**
 * Detail view: the fleet's per-project endpoint (status + lastLogs), falling
 * back to the cached/registry snapshot when the fleet is unreachable.
 * Returns `null` when the slug is unknown everywhere.
 */
export async function fetchProject(slug: string): Promise<ProjectDetailResponse | null> {
	try {
		const detail = await fleetGetProject(slug);
		return {
			source: 'fleet',
			stale: false,
			project: mergeProject(detail, detail, slug),
			lastLogs: typeof detail?.lastLogs === 'string' ? detail.lastLogs : null,
			error: null,
		};
	} catch (err) {
		if (err instanceof FleetError && err.status === 404) return null;
		const snapshot = await fetchProjects();
		const project = snapshot.projects.find((p) => p.slug === slug);
		if (!project) return null;
		return {
			source: snapshot.source,
			stale: snapshot.stale,
			project,
			lastLogs: null,
			error: (err as Error)?.message ?? snapshot.error ?? null,
		};
	}
}

/** Look up one project from the cached/fallback snapshot (still refreshes it). */
export async function findProject(slug: string): Promise<Project | null> {
	const snapshot = await fetchProjects();
	return snapshot.projects.find((p) => p.slug === slug) ?? null;
}

/**
 * Synchronous best-effort list for callers that cannot await (legacy helper).
 * Prefers the last fleet snapshot and falls back to the stale config file.
 */
export function loadProjects(): Project[] {
	if (cache?.data.projects.length) return cache.data.projects;
	return readLegacyProjects();
}

export function getProject(id: string): Project | undefined {
	return loadProjects().find((p) => p.id === id || p.slug === id);
}

/** Full refresh; used by `/api/projects?force=1` and tests. */
export function clearProjectsCache(): void {
	cache = null;
	inflight = null;
}

export const getProjects = loadProjects;
export const getProjectById = getProject;
export default {
	fetchProjects,
	fetchProject,
	findProject,
	loadProjects,
	getProjects,
	getProject,
	getProjectById,
	readLegacyProjects,
	legacyConfigPath,
	clearProjectsCache,
};
