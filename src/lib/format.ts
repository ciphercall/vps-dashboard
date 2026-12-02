// Small formatting helpers shared by the dashboard UI.

/** Normalise an epoch-millis / epoch-seconds / ISO-string timestamp to millis. */
export function toMillis(value?: number | string | null): number | null {
	if (value === null || value === undefined) return null;
	if (typeof value === 'number') {
		if (!Number.isFinite(value) || value <= 0) return null;
		// Heuristic: anything below 1e12 is epoch seconds (1e12 ms ≈ Sep 2001).
		return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
	}
	const trimmed = String(value).trim();
	if (!trimmed) return null;
	if (/^\d+$/.test(trimmed)) return toMillis(Number(trimmed));
	const parsed = Date.parse(trimmed);
	return Number.isNaN(parsed) ? null : parsed;
}

/** `1.4 GB`, `820 MB`, … */
export function formatBytes(n?: number | null): string {
	if (n === null || n === undefined || !Number.isFinite(n)) return '—';
	const abs = Math.abs(n);
	if (abs >= 1e12) return `${(n / 1e12).toFixed(1)} TB`;
	if (abs >= 1e9) return `${(n / 1e9).toFixed(1)} GB`;
	if (abs >= 1e6) return `${(n / 1e6).toFixed(1)} MB`;
	if (abs >= 1e3) return `${(n / 1e3).toFixed(1)} KB`;
	return `${Math.round(n)} B`;
}

/** `42s`, `3m 07s`, `1h 12m`. */
export function formatDuration(seconds?: number | null): string {
	if (seconds === null || seconds === undefined || !Number.isFinite(seconds) || seconds < 0) return '—';
	const total = Math.round(seconds);
	if (total < 60) return `${total}s`;
	const m = Math.floor(total / 60);
	const s = total % 60;
	if (m < 60) return `${m}m ${String(s).padStart(2, '0')}s`;
	const h = Math.floor(m / 60);
	return `${h}h ${String(m % 60).padStart(2, '0')}m`;
}

/** `just now`, `4m ago`, `3d ago`. */
export function formatRelative(value?: number | string | null, now = Date.now()): string {
	const ms = toMillis(value);
	if (ms === null) return '—';
	const delta = Math.max(0, now - ms);
	if (delta < 30_000) return 'just now';
	if (delta < 3_600_000) return `${Math.floor(delta / 60_000)}m ago`;
	if (delta < 86_400_000) return `${Math.floor(delta / 3_600_000)}h ago`;
	return `${Math.floor(delta / 86_400_000)}d ago`;
}

/** Local time string, or `—`. */
export function formatWhen(value?: number | string | null): string {
	const ms = toMillis(value);
	return ms === null ? '—' : new Date(ms).toLocaleString();
}

/** `512 MB · 1 CPU` */
export function formatResources(resources?: { memoryMb?: number; cpus?: number } | null): string {
	if (!resources) return '—';
	const mem = resources.memoryMb ? `${resources.memoryMb} MB` : '—';
	const cpu = resources.cpus ? `${resources.cpus} CPU` : '—';
	return `${mem} · ${cpu}`;
}

/** Short git sha / image tag for dense table cells. */
export function shortRef(ref?: string | null, keep = 12): string {
	if (!ref) return '—';
	const trimmed = String(ref).trim();
	if (!trimmed) return '—';
	// Drop a `repo:` prefix so the tag itself stays readable.
	const tag = trimmed.includes(':') && !trimmed.endsWith(':') ? trimmed.split(':').pop() ?? trimmed : trimmed;
	return tag.length > keep ? `${tag.slice(0, keep)}…` : tag;
}
