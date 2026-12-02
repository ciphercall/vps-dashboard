<script lang="ts">
	import { Activity, Layers, Server } from 'lucide-svelte';
	import { formatBytes, formatDuration } from '$lib/format';
	import type { FleetSummaryPayload, FleetUsage, StorageDisk } from '$lib/types';

	interface Props {
		fleet: FleetSummaryPayload | null;
		disk?: StorageDisk | null;
		usage?: FleetUsage | null;
	}
	let { fleet = null, disk = null, usage = null }: Props = $props();

	const warm = $derived(fleet?.warmCount ?? 0);
	const maxWarm = $derived(fleet?.maxWarmProjects ?? 0);
	const warmPct = $derived(maxWarm > 0 ? Math.min(100, Math.round((warm / maxWarm) * 100)) : 0);
	const queue = $derived(fleet?.queue ?? []);
	const builds = $derived(fleet?.builds ?? []);
	const availableMb = $derived(fleet?.memory?.availableMb ?? null);
	const minFreeMb = $derived(fleet?.memory?.minFreeMb ?? null);
	const ramLow = $derived(
		availableMb !== null && minFreeMb !== null && availableMb < minFreeMb
	);
	const tiers = $derived(fleet?.counts?.byTier ?? {});
	const totalProjects = $derived(fleet?.counts?.total ?? 0);
	const usageTotal = $derived.by(() => {
		const u = usage;
		if (!u || !u.available) return null;
		if (typeof u.totals?.totalBytes === 'number') return u.totals.totalBytes;
		return u.projects.reduce((sum, p) => sum + (p.totalBytes ?? 0), 0);
	});
	const healthLabel = $derived(
		fleet === null ? 'loading' : fleet.ok ? 'healthy' : 'unreachable'
	);
	const healthCls = $derived(
		fleet === null
			? 'bg-slate-500/10 text-slate-400 ring-slate-500/30'
			: fleet.ok
				? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'
				: 'bg-red-500/10 text-red-300 ring-red-400/30'
	);
</script>

<section class="glass mb-6 rounded-2xl p-5">
	<div class="mb-4 flex flex-wrap items-center justify-between gap-2">
		<div class="flex items-center gap-2">
			<Activity class="h-5 w-5 text-cyan-400" />
			<h2 class="text-base font-bold text-slate-100">Fleet</h2>
			<span class="text-xs text-slate-500">
				{fleet?.mode ? `mode ${fleet.mode}` : 'fleet mode unknown'}
				{#if fleet?.uptimeMs != null}
					· up {formatDuration((fleet.uptimeMs ?? 0) / 1000)}
				{/if}
			</span>
		</div>
		<span
			class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide ring-1 {healthCls}"
		>
			<span class="h-1.5 w-1.5 rounded-full bg-current"></span>
			{healthLabel}
		</span>
	</div>

	<div class="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
		<!-- Warm pool -->
		<div class="rounded-xl border border-slate-800/60 bg-slate-900/40 p-3">
			<div class="text-[11px] uppercase tracking-wide text-slate-500">Warm</div>
			<div class="mt-1 font-mono text-lg font-semibold text-slate-100">
				{warm}<span class="text-sm text-slate-500">/{maxWarm || '—'}</span>
			</div>
			<div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800/80">
				<div
					class="h-full rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500 transition-all duration-500"
					style="width: {warmPct}%"
				></div>
			</div>
		</div>

		<!-- Queue -->
		<div class="rounded-xl border border-slate-800/60 bg-slate-900/40 p-3" title={queue.join(', ')}>
			<div class="text-[11px] uppercase tracking-wide text-slate-500">Queue</div>
			<div class="mt-1 font-mono text-lg font-semibold {queue.length ? 'text-amber-300' : 'text-slate-100'}">
				{queue.length}
			</div>
			<div class="mt-1 truncate text-[11px] text-slate-500">
				{queue.length ? queue.join(', ') : 'empty'}
			</div>
		</div>

		<!-- Builds -->
		<div class="rounded-xl border border-slate-800/60 bg-slate-900/40 p-3" title={builds.join(', ')}>
			<div class="text-[11px] uppercase tracking-wide text-slate-500">Builds</div>
			<div class="mt-1 font-mono text-lg font-semibold {builds.length ? 'text-orange-300' : 'text-slate-100'}">
				{builds.length}
			</div>
			<div class="mt-1 truncate text-[11px] text-slate-500">
				{builds.length ? builds.join(', ') : 'idle'}
			</div>
		</div>

		<!-- RAM headroom -->
		<div class="rounded-xl border border-slate-800/60 bg-slate-900/40 p-3"
			title="Available host RAM vs the fleet's free-memory floor">
			<div class="text-[11px] uppercase tracking-wide text-slate-500">RAM headroom</div>
			<div class="mt-1 font-mono text-lg font-semibold {ramLow ? 'text-red-300' : 'text-slate-100'}">
				{availableMb !== null ? `${availableMb} MB` : '—'}
			</div>
			<div class="mt-1 text-[11px] text-slate-500">
				floor {minFreeMb !== null ? `${minFreeMb} MB` : '—'}
			</div>
		</div>

		<!-- Disk -->
		<div class="rounded-xl border border-slate-800/60 bg-slate-900/40 p-3">
			<div class="text-[11px] uppercase tracking-wide text-slate-500">Disk free</div>
			<div class="mt-1 font-mono text-lg font-semibold text-slate-100">
				{disk ? formatBytes(disk.availableBytes) : '—'}
			</div>
			<div class="mt-1 text-[11px] text-slate-500">
				{disk ? `${disk.usedPercent.toFixed(0)}% used on ${disk.mount || '/'}` : 'no sample'}
			</div>
		</div>

		<!-- Fleet disk footprint -->
		<div class="rounded-xl border border-slate-800/60 bg-slate-900/40 p-3"
			title="Images + volumes + backups + logs reported by the janitor">
			<div class="text-[11px] uppercase tracking-wide text-slate-500">Fleet usage</div>
			<div class="mt-1 font-mono text-lg font-semibold text-slate-100">
				{usageTotal !== null ? formatBytes(usageTotal) : '—'}
			</div>
			<div class="mt-1 text-[11px] text-slate-500">
				{usageTotal !== null ? 'janitor report' : 'no report yet'}
			</div>
		</div>
	</div>

	<div class="mt-4 flex flex-wrap items-center gap-3 text-xs text-slate-400">
		<span class="inline-flex items-center gap-1.5">
			<Layers class="h-3.5 w-3.5 text-cyan-400" />
			{totalProjects} projects:
			<span class="font-semibold text-emerald-300">{tiers.live ?? 0} live</span>
			·
			<span class="font-semibold text-cyan-300">{tiers.demo ?? 0} demos</span>
			·
			<span class="font-semibold text-violet-300">{tiers.showcase ?? 0} showcase</span>
		</span>
		{#if fleet?.port != null}
			<span class="inline-flex items-center gap-1.5">
				<Server class="h-3.5 w-3.5 text-slate-500" />
				gatekeeper :{fleet.port}
			</span>
		{/if}
		{#if fleet?.error}
			<span class="text-amber-300/90" title={fleet.error}>fleet warning</span>
		{/if}
	</div>
</section>
