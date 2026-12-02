<script lang="ts">
	import { onMount } from 'svelte';
	import {
		Activity,
		ChevronDown,
		ChevronRight,
		Cpu,
		Database,
		HardDrive,
		MemoryStick,
		RefreshCw,
		Search,
		Server
	} from 'lucide-svelte';
	import Gauge from '$lib/components/Gauge.svelte';
	import ProjectRow from '$lib/components/ProjectRow.svelte';
	import BuildProgress from '$lib/components/BuildProgress.svelte';
	import FleetSummary from '$lib/components/FleetSummary.svelte';
	import StatusBadge from '$lib/components/StatusBadge.svelte';
	import { formatBytes, formatRelative } from '$lib/format';
	import type {
		FleetSummaryPayload,
		Metrics,
		Project,
		ProjectTier,
		ProjectsResponse,
		StoragePayload,
		VpsInfo
	} from '$lib/types';

	/** Refresh cadence for every panel on the page. */
	const REFRESH_MS = 10_000;

	let vps = $state<VpsInfo | null>(null);
	let metrics = $state<Metrics | null>(null);
	let projectsData = $state<ProjectsResponse | null>(null);
	let storage = $state<StoragePayload | null>(null);
	let fleet = $state<FleetSummaryPayload | null>(null);

	let loading = $state(true);
	let refreshing = $state(false);
	let lastUpdated = $state<Date | null>(null);
	let error = $state<string | null>(null);

	let search = $state('');
	let tierFilter = $state<'all' | ProjectTier>('all');
	let showShowcase = $state(false);
	let drawerSlug = $state<string | null>(null);

	async function loadAll(initial = false) {
		if (initial) loading = true;
		refreshing = true;
		error = null;
		try {
			const [vRes, mRes, pRes, sRes, fRes] = await Promise.all([
				fetch('/api/vps'),
				fetch('/api/metrics'),
				fetch('/api/projects'),
				fetch('/api/storage'),
				fetch('/api/fleet')
			]);
			if (vRes.ok) vps = (await vRes.json()) as VpsInfo;
			if (mRes.ok) metrics = (await mRes.json()) as Metrics;
			if (pRes.ok) projectsData = (await pRes.json()) as ProjectsResponse;
			// Storage and fleet are guardrails: a failure must not blank the page.
			if (sRes.ok) {
				try {
					storage = (await sRes.json()) as StoragePayload;
				} catch {
					storage = null;
				}
			}
			if (fRes.ok) {
				try {
					fleet = (await fRes.json()) as FleetSummaryPayload;
				} catch {
					fleet = null;
				}
			}
			lastUpdated = new Date();
		} catch (e) {
			error = (e as Error)?.message ?? 'Failed to load the dashboard';
		} finally {
			loading = false;
			refreshing = false;
		}
	}

	onMount(() => {
		void loadAll(true);
		const id = setInterval(() => void loadAll(false), REFRESH_MS);
		return () => clearInterval(id);
	});

	const allProjects = $derived(projectsData?.projects ?? []);
	const counts = $derived.by(() => {
		const byTier: Record<string, number> = { live: 0, demo: 0, showcase: 0 };
		const byState: Record<string, number> = {};
		for (const project of allProjects) {
			byTier[project.tier] = (byTier[project.tier] ?? 0) + 1;
			byState[project.state] = (byState[project.state] ?? 0) + 1;
		}
		return { total: allProjects.length, byTier, byState };
	});

	const query = $derived(search.trim().toLowerCase());
	const filtered = $derived.by(() => {
		return allProjects.filter((project) => {
			if (tierFilter !== 'all' && project.tier !== tierFilter) return false;
			if (!query) return true;
			const haystack = [
				project.name,
				project.slug,
				project.state,
				project.publicUrl ?? '',
				project.lastBuildSha ?? '',
				...(project.hostnames ?? [])
			]
				.join(' ')
				.toLowerCase();
			return haystack.includes(query);
		});
	});
	const groups = $derived.by(() => ({
		live: filtered.filter((p) => p.tier === 'live'),
		demo: filtered.filter((p) => p.tier === 'demo'),
		showcase: filtered.filter((p) => p.tier === 'showcase')
	}));
	const showcaseVisible = $derived(showShowcase || tierFilter === 'showcase' || query.length > 0);
	const drawerProject = $derived(
		drawerSlug ? (allProjects.find((p) => p.slug === drawerSlug) ?? null) : null
	);
	const tierChips = $derived([
		{ key: 'all' as const, label: 'All', count: counts.total },
		{ key: 'live' as const, label: 'Live', count: counts.byTier.live ?? 0 },
		{ key: 'demo' as const, label: 'Demos', count: counts.byTier.demo ?? 0 },
		{ key: 'showcase' as const, label: 'Showcase', count: counts.byTier.showcase ?? 0 }
	]);

	const cpuPercent = $derived(metrics?.cpu?.usage ?? 0);
	const memPercent = $derived(metrics?.memory?.percent ?? 0);
	const diskPercent = $derived(metrics?.disk?.[0]?.use ?? 0);
	const diskSample = $derived(metrics?.disk?.[0] ?? null);

	const usage = $derived(storage?.usage ?? null);
	const usageRows = $derived.by(() => {
		const current = storage?.usage;
		if (!current || !current.available) return [];
		return [...current.projects].sort((a, b) => (b.totalBytes ?? 0) - (a.totalBytes ?? 0));
	});
	const usageMax = $derived(usageRows.reduce((max, row) => Math.max(max, row.totalBytes ?? 0), 0));
	const usageTotal = $derived.by(() => {
		const current = storage?.usage;
		if (!current || !current.available) return null;
		if (typeof current.totals?.totalBytes === 'number') return current.totals.totalBytes;
		return current.projects.reduce((sum, row) => sum + (row.totalBytes ?? 0), 0);
	});
	const usageUnavailableReason = $derived(
		usage && !usage.available ? (usage.reason ?? 'usage report not generated yet') : ''
	);
	const usageGeneratedAt = $derived(
		usage && usage.available ? (usage.generatedAt ?? null) : null
	);
	const orphanUsage = $derived(
		usageRows.filter((row) => !allProjects.some((project) => project.slug === row.slug))
	);
	const missingUsage = $derived(
		allProjects.filter(
			(project) =>
				project.tier !== 'showcase' && !usageRows.some((row) => row.slug === project.slug)
		).length
	);

	function openLogs(slug: string) {
		drawerSlug = slug;
	}

	function formatUptime(sec?: number) {
		if (!sec) return '—';
		const d = Math.floor(sec / 86400);
		const h = Math.floor((sec % 86400) / 3600);
		const m = Math.floor((sec % 3600) / 60);
		return `${d}d ${h}h ${m}m`;
	}

	function usageBarPercent(total?: number) {
		if (!usageMax || !total) return 0;
		return Math.max(2, Math.round((total / usageMax) * 100));
	}
</script>

{#snippet projectTable(list: Project[])}
	<div class="table-scroll rounded-xl border border-slate-800/60">
		<table class="w-full text-sm">
			<thead class="bg-slate-900/50 text-[11px] uppercase tracking-wide text-slate-400">
				<tr>
					<th class="px-3 py-2 text-left">Project</th>
					<th class="px-3 py-2 text-left">State</th>
					<th class="px-3 py-2 text-left">Runtime</th>
					<th class="px-3 py-2 text-left">Build</th>
					<th class="px-3 py-2 text-left">Visits</th>
					<th class="px-3 py-2 text-left">Actions</th>
				</tr>
			</thead>
			<tbody>
				{#each list as project (project.slug)}
					<ProjectRow
						project={project}
						columns={6}
						onChanged={() => loadAll(false)}
						onLogs={openLogs}
					/>
				{/each}
			</tbody>
		</table>
	</div>
{/snippet}

<!-- Hero -->
<section class="mb-6 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
	<div>
		<h1 class="text-2xl font-bold sm:text-3xl">
			<span class="gradient-text">VPS Operations</span> Dashboard
		</h1>
		<p class="mt-1 text-sm text-slate-400">
			Fleet health, project control and visitor analytics for every on-demand project behind the
			gatekeeper.
		</p>
	</div>
	<div class="flex items-center gap-3">
		{#if lastUpdated}
			<span class="text-xs text-slate-500">Updated {lastUpdated.toLocaleTimeString()}</span>
		{/if}
		<button
			type="button"
			class="btn btn-ghost btn-sm"
			onclick={() => loadAll(false)}
			disabled={refreshing}
		>
			<RefreshCw class="h-4 w-4 {refreshing ? 'animate-spin' : ''}" />
			Refresh
		</button>
	</div>
</section>

{#if error}
	<div class="mb-6 rounded-xl border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-300">
		{error}
	</div>
{/if}

{#if projectsData?.stale}
	<div class="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
		<strong>Fleet API unreachable.</strong> Showing the static legacy snapshot from
		<code>config/projects.json</code>; states and actions may be wrong.
		{#if projectsData.error}
			<span class="text-amber-300/80">({projectsData.error})</span>
		{/if}
	</div>
{:else if projectsData && projectsData.statusOk === false}
	<div class="mb-6 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-200">
		Registry loaded, but <code>/_fleet/status</code> failed.
		{#if projectsData.error}
			<span class="text-amber-300/80">{projectsData.error}</span>
		{/if}
		Check <code>FLEET_ADMIN_TOKEN</code> / <code>FLEET_ADMIN_TOKEN_FILE</code>.
	</div>
{/if}

<!-- Fleet summary strip -->
<FleetSummary fleet={fleet} disk={storage?.disk ?? null} usage={storage?.usage ?? null} />

<!-- VPS info + gauges -->
<section class="mb-6 grid grid-cols-1 gap-4 lg:grid-cols-5">
	<div class="glass gradient-border rounded-2xl p-5 lg:col-span-2">
		<div class="mb-4 flex items-center justify-between">
			<div class="flex items-center gap-2">
				<Server class="h-5 w-5 text-cyan-400" />
				<h2 class="text-base font-bold text-slate-100">VPS Configuration</h2>
			</div>
			<StatusBadge status="ready" />
		</div>

		{#if loading && !vps}
			<div class="space-y-3">
				{#each Array(8) as _}
					<div class="skeleton h-4 w-full"></div>
				{/each}
			</div>
		{:else if vps}
			<dl class="grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">Hostname</dt>
					<dd class="font-mono text-slate-200">{vps.hostname ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">IP</dt>
					<dd class="font-mono text-slate-200">{vps.ip ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">OS</dt>
					<dd class="text-slate-200">{vps.os ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">CPU</dt>
					<dd class="text-slate-200">{vps.cpuCores ?? '—'} cores</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">RAM</dt>
					<dd class="text-slate-200">
						{vps.ramBytes != null ? formatBytes(vps.ramBytes) : '—'}
					</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">Disk</dt>
					<dd class="text-slate-200">{vps.disk ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">Region</dt>
					<dd class="text-slate-200">{vps.region ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">Provider</dt>
					<dd class="text-slate-200">{vps.provider ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">Docker</dt>
					<dd class="font-mono text-slate-200">{vps.dockerVersion ?? '—'}</dd>
				</div>
				<div>
					<dt class="text-xs uppercase tracking-wide text-slate-500">Containers</dt>
					<dd class="text-slate-200">{vps.containerCount ?? '—'}</dd>
				</div>
				<div class="col-span-2">
					<dt class="text-xs uppercase tracking-wide text-slate-500">Uptime</dt>
					<dd class="text-slate-200">{formatUptime(vps.uptime)}</dd>
				</div>
			</dl>
		{:else}
			<div class="text-sm text-slate-500">No VPS data yet.</div>
		{/if}
	</div>

	<div class="glass rounded-2xl p-5 lg:col-span-3">
		<div class="mb-4 flex items-center gap-2">
			<Activity class="h-5 w-5 text-cyan-400" />
			<h2 class="text-base font-bold text-slate-100">Resource Usage</h2>
		</div>
		{#if loading && !metrics}
			<div class="grid grid-cols-3 gap-4">
				{#each Array(3) as _}
					<div class="flex flex-col items-center gap-3">
						<div class="skeleton h-32 w-32 rounded-full"></div>
						<div class="skeleton h-4 w-20"></div>
					</div>
				{/each}
			</div>
		{:else}
			<div class="grid grid-cols-1 gap-6 sm:grid-cols-3">
				<Gauge value={cpuPercent} label="CPU" unit="%" />
				<Gauge value={memPercent} label="Memory" unit="%" />
				<Gauge value={diskPercent} label="Disk" unit="%" />
			</div>
			<div class="mt-4 grid grid-cols-3 gap-2 text-center text-xs text-slate-500">
				<div>
					<Cpu class="mx-auto mb-1 h-4 w-4" />
					{cpuPercent.toFixed(1)}%
				</div>
				<div>
					<MemoryStick class="mx-auto mb-1 h-4 w-4" />
					{metrics?.memory?.used != null ? formatBytes(metrics.memory.used) : '—'} / {metrics?.memory
						?.total != null
						? formatBytes(metrics.memory.total)
						: '—'}
				</div>
				<div>
					<HardDrive class="mx-auto mb-1 h-4 w-4" />
					{diskSample ? `${formatBytes(diskSample.used)} / ${formatBytes(diskSample.size)}` : '—'}
				</div>
			</div>
		{/if}
	</div>
</section>

<!-- Storage guardrails + per-project usage -->
{#if storage}
	<section class="glass mb-6 rounded-2xl p-5">
		<div class="mb-3 flex flex-wrap items-center justify-between gap-2">
			<div class="flex items-center gap-2">
				<HardDrive class="h-5 w-5 text-cyan-400" />
				<h2 class="text-base font-bold text-slate-100">Storage</h2>
			</div>
			<div class="flex flex-wrap items-center gap-2">
				{#if storage.belowFloor}
					<span class="rounded-full bg-red-500/15 px-2 py-0.5 text-xs font-medium text-red-300">
						Low disk — below {formatBytes(storage.hardFloorBytes)} free
					</span>
				{:else}
					<span class="rounded-full bg-emerald-500/10 px-2 py-0.5 text-xs font-medium text-emerald-300">
						Healthy
					</span>
				{/if}
				<span class="rounded-full bg-slate-800/70 px-2 py-0.5 text-xs text-slate-300 ring-1 ring-slate-700">
					Fleet {storage.fleet.warmCount}/{storage.fleet.maxWarmProjects || '—'} warm ·
					{storage.fleet.queue.length} queued · {storage.fleet.builds.length} building
				</span>
			</div>
		</div>

		<div class="grid grid-cols-2 gap-4 text-sm sm:grid-cols-4">
			<div>
				<dt class="text-xs uppercase tracking-wide text-slate-500">Free</dt>
				<dd class="font-mono text-slate-200">
					{storage.disk ? formatBytes(storage.disk.availableBytes) : '—'}
				</dd>
			</div>
			<div>
				<dt class="text-xs uppercase tracking-wide text-slate-500">Used</dt>
				<dd class="font-mono text-slate-200">
					{storage.disk ? formatBytes(storage.disk.usedBytes) : '—'} / {storage.disk
						? formatBytes(storage.disk.sizeBytes)
						: '—'}
					<span class="text-slate-500">({(storage.disk?.usedPercent ?? 0).toFixed(0)}%)</span>
				</dd>
			</div>
			<div>
				<dt class="text-xs uppercase tracking-wide text-slate-500">Last janitor pass</dt>
				<dd class="text-slate-200">
					{#if storage.janitor.lastRun}
						reclaimed {formatBytes(storage.janitor.lastRun.reclaimedBytes)}
						<span class="text-slate-500">({storage.janitor.lastRun.timestamp})</span>
					{:else}
						<span class="text-slate-500">no pass recorded</span>
					{/if}
				</dd>
			</div>
			<div>
				<dt class="text-xs uppercase tracking-wide text-slate-500">Visits rows</dt>
				<dd class="text-slate-200">
					{(storage.visits?.total ?? 0).toLocaleString()}
					<span class="text-slate-500">
						{storage.visits?.retentionDays
							? `(keep ${storage.visits.retentionDays}d)`
							: '(retention off)'}
					</span>
				</dd>
			</div>
		</div>

		<div class="mt-5">
			<div class="mb-2 flex flex-wrap items-center justify-between gap-2">
				<h3 class="text-xs font-semibold uppercase tracking-wide text-slate-500">
					Per-project disk usage
				</h3>
				{#if usageTotal !== null}
					<span class="text-xs text-slate-500">
						total {formatBytes(usageTotal)}
						{#if usageGeneratedAt}
							· report {formatRelative(usageGeneratedAt)}
						{/if}
					</span>
				{/if}
			</div>

			{#if usageRows.length === 0}
				<p
					class="rounded-lg border border-slate-800/60 bg-slate-900/40 px-3 py-2 text-xs text-slate-400"
				>
					No usage report yet — the janitor writes it after its next pass.
					{#if usageUnavailableReason}
						<span class="text-slate-500">({usageUnavailableReason})</span>
					{/if}
				</p>
			{:else}
				<div class="table-scroll rounded-xl border border-slate-800/60">
					<table class="w-full text-sm">
						<thead class="bg-slate-900/50 text-[11px] uppercase tracking-wide text-slate-400">
							<tr>
								<th class="px-3 py-2 text-left">Project</th>
								<th class="px-3 py-2 text-right">Images</th>
								<th class="px-3 py-2 text-right">Volumes</th>
								<th class="px-3 py-2 text-right">Backups</th>
								<th class="px-3 py-2 text-right">Logs</th>
								<th class="px-3 py-2 text-left">Total</th>
							</tr>
						</thead>
						<tbody>
							{#each usageRows.slice(0, 12) as row (row.slug)}
								<tr class="border-t border-slate-800/40">
									<td class="px-3 py-2 font-mono text-xs text-slate-300">
										{row.slug}
										{#if orphanUsage.some((o) => o.slug === row.slug)}
											<span
												class="ml-1 rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300 ring-1 ring-amber-500/30"
												title="Reported by the janitor but not present in the fleet registry"
												>orphan</span
											>
										{/if}
									</td>
									<td class="px-3 py-2 text-right font-mono text-xs text-slate-400">
										{formatBytes(row.imagesBytes)}
									</td>
									<td class="px-3 py-2 text-right font-mono text-xs text-slate-400">
										{formatBytes(row.volumesBytes)}
									</td>
									<td class="px-3 py-2 text-right font-mono text-xs text-slate-400">
										{formatBytes(row.backupsBytes)}
									</td>
									<td class="px-3 py-2 text-right font-mono text-xs text-slate-400">
										{formatBytes(row.logsBytes)}
									</td>
									<td class="px-3 py-2">
										<div class="flex items-center gap-2">
											<div class="h-1.5 w-24 overflow-hidden rounded-full bg-slate-800/80">
												<div
													class="h-full rounded-full bg-gradient-to-r from-cyan-400 to-indigo-500"
													style="width: {usageBarPercent(row.totalBytes)}%"
												></div>
											</div>
											<span class="font-mono text-xs text-slate-200">
												{formatBytes(row.totalBytes)}
											</span>
										</div>
									</td>
								</tr>
							{/each}
						</tbody>
					</table>
				</div>
				{#if usageRows.length > 12}
					<p class="mt-1 text-xs text-slate-500">
						+ {usageRows.length - 12} smaller project{usageRows.length - 12 === 1 ? '' : 's'} not
						shown.
					</p>
				{/if}
				{#if orphanUsage.length}
					<p class="mt-2 text-xs text-amber-300/90">
						The report includes {orphanUsage.length} slug{orphanUsage.length === 1 ? '' : 's'} that
						are not in the fleet registry
						({orphanUsage.map((o) => o.slug).join(', ')}) — leftovers from a removed project.
						Review the janitor report before deleting anything.
					</p>
				{/if}
				{#if missingUsage > 0}
					<p class="mt-1 text-xs text-slate-500">
						{missingUsage} non-showcase project{missingUsage === 1 ? '' : 's'} have no usage
						reported yet (never provisioned).
					</p>
				{/if}
			{/if}
		</div>

		<div class="mt-4">
			<div class="flex flex-wrap items-center justify-between gap-2">
				<h3 class="text-xs font-semibold uppercase tracking-wide text-slate-500">Janitor</h3>
				<span class="text-[11px] text-slate-500">
					log <code>{storage.janitor.logPath}</code>
				</span>
			</div>
			{#if storage.janitor.recent.length}
				<details class="mt-1">
					<summary class="cursor-pointer text-xs text-slate-400">Recent janitor output</summary>
					<pre
						class="mt-1 max-h-40 overflow-auto rounded-lg border border-slate-800/60 bg-slate-950/80 p-3 font-mono text-[11px] text-slate-400">{storage.janitor.recent.join(
							'\n'
						)}</pre>
				</details>
			{:else}
				<p class="text-xs text-slate-500">
					No janitor log at this path — mount <code>/var/log</code> or set
					<code>JANITOR_LOG</code>.
				</p>
			{/if}
		</div>
	</section>
{/if}

<!-- Projects, grouped by tier -->
<section class="glass rounded-2xl p-5">
	<div class="mb-4 flex flex-wrap items-center justify-between gap-3">
		<div class="flex items-center gap-2">
			<Database class="h-5 w-5 text-cyan-400" />
			<h2 class="text-base font-bold text-slate-100">Projects</h2>
			<span class="text-xs text-slate-500">
				{counts.total} in the fleet registry · {counts.byTier.live ?? 0} live ·
				{counts.byTier.demo ?? 0} demos · {counts.byTier.showcase ?? 0} showcase
			</span>
		</div>
		<span class="text-xs text-slate-500">
			{filtered.length === counts.total
				? `${filtered.length} shown`
				: `${filtered.length} of ${counts.total} shown`}
		</span>
	</div>

	<div class="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center">
		<div class="relative min-w-[14rem] flex-1">
			<Search class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
			<input
				class="input pl-9"
				type="search"
				placeholder="Search name, slug, hostname, state or build sha…"
				bind:value={search}
			/>
		</div>
		<div class="flex flex-wrap items-center gap-1.5">
			{#each tierChips as chip (chip.key)}
				<button
					type="button"
					class="rounded-full px-3 py-1.5 text-xs font-semibold ring-1 transition-colors {tierFilter ===
					chip.key
						? 'bg-cyan-400/15 text-cyan-200 ring-cyan-400/40'
						: 'bg-slate-800/60 text-slate-400 ring-slate-700 hover:text-slate-200'}"
					onclick={() => (tierFilter = chip.key)}
				>
					{chip.label}
					<span class="ml-1 text-[10px] opacity-70">{chip.count}</span>
				</button>
			{/each}
		</div>
	</div>

	{#if loading && allProjects.length === 0}
		<div class="space-y-3">
			{#each Array(4) as _}
				<div class="skeleton h-12 w-full"></div>
			{/each}
		</div>
	{:else if allProjects.length === 0}
		<div class="py-10 text-center text-slate-500">
			No projects reported by the fleet registry.
		</div>
	{:else if filtered.length === 0}
		<div class="py-10 text-center text-slate-500">No project matches “{search}”.</div>
	{:else}
		<div class="space-y-6">
			{#if groups.live.length}
				<div>
					<div class="mb-2 flex items-center gap-2">
						<h3 class="text-sm font-semibold text-emerald-300">Live</h3>
						<span class="text-xs text-slate-500">
							{groups.live.length} pinned stack{groups.live.length === 1 ? '' : 's'} — real
							projects, never auto-evicted
						</span>
					</div>
					{@render projectTable(groups.live)}
				</div>
			{/if}

			{#if groups.demo.length}
				<div>
					<div class="mb-2 flex items-center gap-2">
						<h3 class="text-sm font-semibold text-cyan-300">Demos</h3>
						<span class="text-xs text-slate-500">
							{groups.demo.length} on-demand stack{groups.demo.length === 1 ? '' : 's'} — wake on
							request, LRU-evicted
						</span>
					</div>
					{@render projectTable(groups.demo)}
				</div>
			{/if}

			{#if groups.showcase.length}
				<div>
					<button
						type="button"
						class="mb-2 flex w-full items-center gap-2 text-left"
						onclick={() => (showShowcase = !showShowcase)}
						aria-expanded={showcaseVisible}
					>
						{#if showcaseVisible}
							<ChevronDown class="h-4 w-4 text-slate-400" />
						{:else}
							<ChevronRight class="h-4 w-4 text-slate-400" />
						{/if}
						<h3 class="text-sm font-semibold text-violet-300">Showcase</h3>
						<span class="text-xs text-slate-500">
							{groups.showcase.length} static page{groups.showcase.length === 1 ? '' : 's'} — no
							container, no database
						</span>
					</button>
					{#if showcaseVisible}
						{@render projectTable(groups.showcase)}
					{/if}
				</div>
			{/if}
		</div>
	{/if}
</section>

<!-- Log / build drawer -->
<BuildProgress
	slug={drawerSlug}
	project={drawerProject}
	onClose={() => (drawerSlug = null)}
	onChanged={() => loadAll(false)}
/>
