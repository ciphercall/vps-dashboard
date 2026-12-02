// Shared types for the VPS operations dashboard.
//
// The dashboard is fleet-aware: the single source of truth for the project list
// is the on-demand-gatekeeper fleet API (`config/fleet.json` -> baseUrl).
// `config/projects.json` survives only as a stale fallback for when that API is
// unreachable, so both shapes are modelled here.

/** Registry tier. Live projects are pinned, demos are on-demand, showcase entries are static pages. */
export type ProjectTier = 'live' | 'demo' | 'showcase';

/** Fleet lifecycle state reported by on-demand-gatekeeper. */
export type FleetState =
	| 'cold'
	| 'queued'
	| 'provisioning'
	| 'building'
	| 'starting'
	| 'ready'
	| 'idle'
	| 'stopping'
	| 'error'
	| 'showcase';

export interface ProjectResources {
	memoryMb: number;
	cpus: number;
}

export interface ProjectDatabase {
	mode: string;
	engine?: string | null;
	name?: string | null;
}

export interface ProjectRoute {
	hostname: string;
	upstreamPort: number;
}

/** Entry as served by `GET /_fleet/registry` (public). */
export interface RegistryProject {
	slug: string;
	name: string;
	tier: ProjectTier | string;
	enabled: boolean;
	pinned: boolean;
	hostnames: string[];
	publicUrl: string | null;
	routes: ProjectRoute[];
	state: FleetState | string;
	message?: string | null;
	resources: ProjectResources;
	database: ProjectDatabase;
	estimatedBuildSeconds?: number | null;
	idleTimeoutMs?: number | null;
	showcase?: boolean;
	/** Optional per-project access-log paths; falls back to the fleet access dir. */
	logSources?: string[];
}

/**
 * Entry as served by `GET /_fleet/status` and the project mutations.
 * Timestamps are whatever the gatekeeper uses (epoch millis or ISO string);
 * the UI normalises with `toMillis()`.
 */
export interface FleetProjectStatus extends RegistryProject {
	queuePosition?: number | null;
	readyAt?: number | string | null;
	lastReadyAt?: number | string | null;
	lastRequestAt?: number | string | null;
	lastProvisionedAt?: number | string | null;
	lastBuildSha?: string | null;
	currentImageTag?: string | null;
	previousImageTag?: string | null;
	lastError?: string | null;
	dbReady?: boolean | null;
	dbSeeded?: boolean | null;
}

/** `GET /_fleet/projects/:slug` — status plus the tail of the build log. */
export interface FleetProjectDetail extends FleetProjectStatus {
	lastLogs?: string | null;
}

export interface FleetRegistry {
	version?: string | number | null;
	generatedAt?: string | number | null;
	projects: RegistryProject[];
}

export interface FleetMemory {
	availableMb: number;
	minFreeMb: number;
}

export interface FleetStatus {
	mode: string;
	port?: number | null;
	uptimeMs: number;
	projects: FleetProjectStatus[];
	queue: string[];
	warmCount: number;
	maxWarmProjects: number;
	builds: string[];
	memory: FleetMemory;
	limits?: Record<string, unknown>;
}

export interface FleetHealth {
	ok: boolean;
	mode: string;
	uptimeMs: number;
}

export interface FleetUsageProject {
	slug: string;
	imagesBytes?: number;
	volumesBytes?: number;
	backupsBytes?: number;
	logsBytes?: number;
	totalBytes?: number;
}

export interface FleetUsageTotals {
	imagesBytes?: number;
	volumesBytes?: number;
	backupsBytes?: number;
	logsBytes?: number;
	totalBytes?: number;
}

export type FleetUsage =
	| {
			available: true;
			generatedAt?: number | string | null;
			projects: FleetUsageProject[];
			totals?: FleetUsageTotals;
			reason?: undefined;
	  }
	| { available: false; reason?: string; projects?: undefined; totals?: undefined };

/** Frame payload of `GET /_fleet/projects/:slug/events` (`event: state`). */
export interface FleetStateEvent {
	slug: string;
	state: string;
	message?: string | null;
	queuePosition?: number | null;
	readyAt?: number | string | null;
	lastReadyAt?: number | string | null;
	lastError?: string | null;
	estimatedBuildSeconds?: number | null;
	idleTimeoutMs?: number | null;
	ts?: number;
}

// ---------------------------------------------------------------------------
// Dashboard-facing shapes
// ---------------------------------------------------------------------------

/**
 * A project as the dashboard renders it: registry entry + status merged, or a
 * legacy `config/projects.json` entry when the fleet API cannot be reached.
 */
export interface Project {
	/** Route/DB key. Matches the fleet registry slug. */
	id: string;
	slug: string;
	name: string;
	tier: ProjectTier;
	enabled: boolean;
	pinned: boolean;
	showcase: boolean;
	hostnames: string[];
	publicUrl: string | null;
	routes: ProjectRoute[];
	state: string;
	message: string | null;
	resources: ProjectResources;
	database: ProjectDatabase;
	estimatedBuildSeconds: number | null;
	idleTimeoutMs: number | null;
	queuePosition: number | null;
	readyAt: number | string | null;
	lastReadyAt: number | string | null;
	lastRequestAt: number | string | null;
	lastProvisionedAt: number | string | null;
	lastBuildSha: string | null;
	currentImageTag: string | null;
	previousImageTag: string | null;
	lastError: string | null;
	dbReady: boolean | null;
	dbSeeded: boolean | null;
	healthUrl?: string | null;
	logSources: string[];
	/** `fallback` means the fleet registry was unreachable and the stale file was used. */
	source: 'fleet' | 'fallback';
}

export interface ProjectsResponse {
	source: 'fleet' | 'fallback';
	/** True when the payload came from `config/projects.json` instead of the fleet. */
	stale: boolean;
	version?: string | number | null;
	generatedAt?: string | number | null;
	/** Why the fleet could not be reached, when `stale` is true. */
	error?: string | null;
	/** `false` when the registry worked but the token-protected status did not. */
	statusOk: boolean;
	projects: Project[];
	timestamp: number;
}

export interface FleetSummaryPayload {
	ok: boolean;
	source: 'fleet' | 'fallback';
	mode?: string | null;
	port?: number | null;
	uptimeMs?: number | null;
	warmCount: number;
	maxWarmProjects: number;
	queue: string[];
	builds: string[];
	memory?: FleetMemory | null;
	limits?: Record<string, unknown> | null;
	counts: {
		total: number;
		byTier: Record<string, number>;
		byState: Record<string, number>;
	};
	error?: string | null;
	timestamp: number;
}

export interface ProjectDetailResponse {
	source: 'fleet' | 'fallback';
	stale: boolean;
	project: Project;
	lastLogs: string | null;
	error?: string | null;
}

/** Warm/queue snapshot shipped with `GET /api/storage`. */
export interface StorageFleetSummary {
	ok: boolean;
	mode: string | null;
	warmCount: number;
	maxWarmProjects: number;
	queue: string[];
	builds: string[];
	availableMb: number | null;
	minFreeMb: number | null;
	error: string | null;
}

export interface StorageDisk {
	mount: string;
	sizeBytes: number;
	usedBytes: number;
	availableBytes: number;
	usedPercent: number;
}

export interface StorageJanitor {
	logPath: string;
	present: boolean;
	lastRun: { timestamp: string; reclaimedBytes: number } | null;
	recent: string[];
}

/** `GET /api/storage` — disk guardrails, janitor pass, visits size, fleet usage. */
export interface StoragePayload {
	disk: StorageDisk | null;
	hardFloorBytes: number;
	belowFloor: boolean | null;
	janitor: StorageJanitor;
	usage: FleetUsage;
	visits: {
		total: number;
		oldestMs: number | null;
		newestMs: number | null;
		retentionDays: number;
	};
	accessLogDir: string;
	fleet: StorageFleetSummary;
	timestamp: number;
}

/** `GET /api/projects/:slug/visits` */
export interface VisitListResponse {
	visits: Visit[];
	total: number;
	limit: number;
	offset: number;
}

// ---------------------------------------------------------------------------
// Visits / host metrics (unchanged)
// ---------------------------------------------------------------------------

export interface Visit {
	id?: number;
	project_id: string;
	ip: string;
	country_code?: string | null;
	country_name?: string | null;
	path?: string | null;
	user_agent?: string | null;
	status?: number | null;
	ts: number;
}

export interface VisitSummary {
	total: number;
	today: number;
	last7d: number;
	topCountries: { code: string | null; name: string | null; count: number }[];
}

export interface CpuMetrics {
	load: number;
	cores: number;
	usage: number;
	perCore: number[];
}

export interface MemoryMetrics {
	total: number;
	used: number;
	free: number;
	available: number;
	percent: number;
}

export interface DiskMetrics {
	fs: string;
	type?: string;
	size: number;
	used: number;
	available: number;
	use: number;
	mount: string;
}

export interface Metrics {
	cpu: CpuMetrics;
	memory: MemoryMetrics;
	disk: DiskMetrics[];
	uptime: number;
	timestamp: number;
}

export interface VpsInfo {
	hostname: string;
	ip: string;
	os: string;
	cpuCores: number;
	ramBytes: number;
	disk: string;
	region?: string;
	provider?: string;
	dockerVersion?: string;
	containerCount?: number;
	uptime: number;
}

export interface ContainerInfo {
	id: string;
	name: string;
	image: string;
	status: string;
	ports: string;
	state: string;
}

export interface LogState {
	path: string;
	inode: number | null;
	offset: number;
	size: number;
	updated_at: number;
}
