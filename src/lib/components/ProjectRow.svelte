<script lang="ts">
	import CountryFlag from './CountryFlag.svelte';
	import StatusBadge from './StatusBadge.svelte';
	import TierBadge from './TierBadge.svelte';
	import QueueBadge from './QueueBadge.svelte';
	import { isPrivateIp } from '$lib/ip';
	import { formatRelative, formatResources, shortRef } from '$lib/format';
	import type { Project, Visit, VisitListResponse, VisitSummary } from '$lib/types';

	type Action = 'deploy' | 'redeploy' | 'teardown' | 'reset-db';

	const ACTION_LABEL: Record<Action, string> = {
		deploy: 'Deploy',
		redeploy: 'Redeploy',
		teardown: 'Teardown',
		'reset-db': 'Reset DB'
	};

	/** States where the fleet already owns the project and actions must wait. */
	const BUSY_STATES = ['queued', 'provisioning', 'building', 'starting', 'stopping'];

	interface Props {
		project: Project;
		columns?: number;
		onChanged?: () => void;
		onLogs?: (slug: string) => void;
	}
	let { project, columns = 6, onChanged, onLogs }: Props = $props();

	let expanded = $state(false);
	let visits = $state<Visit[]>([]);
	let visitsLoading = $state(false);
	let visitsPage = $state(1);
	let visitsPageSize = $state(10);
	let visitsTotal = $state(0);
	let summary = $state<VisitSummary | null>(null);
	let busy = $state<Action | null>(null);
	let confirmAction = $state<'teardown' | 'reset-db' | null>(null);
	let error = $state<string | null>(null);
	let notice = $state<string | null>(null);

	const fleetState = $derived(String(project.state ?? 'unknown').toLowerCase());
	const isBusy = $derived(BUSY_STATES.includes(fleetState));
	const isShowcase = $derived(project.tier === 'showcase');
	const actionsLocked = $derived(isBusy || busy !== null);
	const internalPort = $derived.by(() => {
		const ports = [...new Set(project.routes.map((r) => r.upstreamPort).filter(Boolean))];
		return ports.length ? ports : [];
	});
	const hostnames = $derived(
		[...new Set([...(project.hostnames ?? []), ...(project.routes ?? []).map((r) => r.hostname)])].filter(
			Boolean
		)
	);
	const dbMode = $derived(
		[project.database?.mode, project.database?.engine].filter(Boolean).join(' · ') || '—'
	);
	const buildSha = $derived(shortRef(project.lastBuildSha));
	const imageTag = $derived(shortRef(project.currentImageTag, 18));
	const totalPages = $derived(Math.max(1, Math.ceil(visitsTotal / visitsPageSize)));

	async function loadVisits(page = 1) {
		visitsLoading = true;
		error = null;
		try {
			const offset = (page - 1) * visitsPageSize;
			const [vRes, sRes] = await Promise.all([
				fetch(
					`/api/projects/${encodeURIComponent(project.slug)}/visits?limit=${visitsPageSize}&offset=${offset}`
				),
				fetch(`/api/projects/${encodeURIComponent(project.slug)}/visits/summary`)
			]);
			if (vRes.ok) {
				const data = (await vRes.json()) as VisitListResponse;
				visits = data.visits ?? [];
				visitsTotal = data.total ?? visits.length;
				visitsPage = page;
			}
			if (sRes.ok) {
				summary = (await sRes.json()) as VisitSummary;
			}
		} catch (e) {
			error = (e as Error)?.message ?? 'Failed to load visits';
		} finally {
			visitsLoading = false;
		}
	}

	async function toggle() {
		expanded = !expanded;
		if (expanded && visits.length === 0 && !visitsLoading) {
			await loadVisits(1);
		}
	}

	async function runAction(action: Action) {
		busy = action;
		error = null;
		notice = null;
		try {
			const destructive = action === 'teardown' || action === 'reset-db';
			const res = await fetch(`/api/projects/${encodeURIComponent(project.slug)}/${action}`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(destructive ? { 'X-Confirm-Project': project.slug } : {})
				},
				body: JSON.stringify(destructive ? { confirm: project.slug } : {})
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!res.ok || data?.ok === false) {
				throw new Error(data?.error ?? `${ACTION_LABEL[action]} failed (HTTP ${res.status})`);
			}
			confirmAction = null;
			notice = `${ACTION_LABEL[action]} requested — following progress in the log drawer.`;
			onChanged?.();
			if (action !== 'teardown') onLogs?.(project.slug);
		} catch (e) {
			error = (e as Error)?.message ?? `${ACTION_LABEL[action]} failed`;
		} finally {
			busy = null;
		}
	}

	function confirm(action: 'teardown' | 'reset-db') {
		confirmAction = action;
	}

	async function confirmAndRun() {
		if (!confirmAction) return;
		await runAction(confirmAction);
	}
</script>

<tr class="table-row-expand border-b border-slate-800/60">
	<!-- Project -->
	<td class="px-3 py-3 align-top">
		<div class="flex items-start gap-2">
			<button
				type="button"
				class="mt-0.5 flex items-center gap-1 text-left"
				onclick={toggle}
				aria-expanded={expanded}
				aria-label={expanded ? 'Hide visits' : 'Show visits'}
			>
				<svg
					class="h-4 w-4 text-slate-400 transition-transform {expanded ? 'rotate-90' : ''}"
					viewBox="0 0 24 24"
					fill="none"
					stroke="currentColor"
					stroke-width="2"
				>
					<path d="M9 6l6 6-6 6" stroke-linecap="round" stroke-linejoin="round" />
				</svg>
			</button>
			<div class="min-w-0">
				<div class="flex flex-wrap items-center gap-2">
					<span class="font-semibold text-slate-100">{project.name}</span>
					<TierBadge tier={project.tier} pinned={project.pinned} />
					{#if !project.enabled}
						<span
							class="rounded-full bg-slate-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400 ring-1 ring-slate-500/30"
							title="Disabled in the fleet registry — requests will not wake it"
						>disabled</span>
					{/if}
				</div>
				<div class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px]">
					<span class="font-mono text-slate-500">{project.slug}</span>
					{#each hostnames.slice(0, 2) as host}
						<a
							href="https://{host}"
							target="_blank"
							rel="noopener"
							class="text-cyan-400/90 hover:underline"
							>{host}</a
						>
					{/each}
					{#if hostnames.length > 2}
						<span class="text-slate-500" title={hostnames.slice(2).join(', ')}
							>+{hostnames.length - 2} more</span
						>
					{/if}
				</div>
			</div>
		</div>
	</td>

	<!-- State -->
	<td class="px-3 py-3 align-top">
		<div class="flex flex-wrap items-center gap-1.5">
			<StatusBadge status={project.state ?? 'unknown'} />
			<QueueBadge state={project.state} position={project.queuePosition} />
		</div>
		{#if project.message}
			<p class="mt-1 max-w-[16rem] truncate text-[11px] text-slate-400" title={project.message}>
				{project.message}
			</p>
		{/if}
		{#if fleetState === 'error' && project.lastError}
			<p class="mt-1 max-w-[16rem] truncate text-[11px] text-red-300" title={project.lastError}>
				{project.lastError}
			</p>
		{/if}
		{#if isBusy}
			<div class="mt-1.5 h-1 w-full max-w-[9rem] overflow-hidden rounded-full bg-slate-800/80">
				<div class="h-full w-1/2 animate-pulse rounded-full bg-cyan-400/80"></div>
			</div>
		{/if}
	</td>

	<!-- Runtime -->
	<td class="px-3 py-3 align-top text-xs text-slate-300">
		{#if isShowcase}
			<span class="text-slate-500">static page</span>
		{:else}
			<div class="space-y-0.5">
				<div>
					<span class="text-slate-500">port</span>
					<span class="font-mono text-slate-200"
						>{internalPort.length ? internalPort.join(', ') : '—'}</span
					>
				</div>
				<div><span class="text-slate-500">res</span> {formatResources(project.resources)}</div>
				<div class="truncate" title={dbMode}>
					<span class="text-slate-500">db</span> {dbMode}
					{#if project.dbSeeded === false}
						<span class="text-amber-300/80">(unseeded)</span>
					{:else if project.dbReady === false}
						<span class="text-amber-300/80">(not ready)</span>
					{/if}
				</div>
			</div>
		{/if}
	</td>

	<!-- Build -->
	<td class="px-3 py-3 align-top text-xs text-slate-300">
		{#if isShowcase}
			<span class="text-slate-500">—</span>
		{:else}
			<div class="space-y-0.5">
				<div title={project.lastBuildSha ?? ''}>
					<span class="text-slate-500">sha</span>
					<span class="font-mono text-slate-200">{buildSha}</span>
				</div>
				<div class="truncate" title={project.currentImageTag ?? ''}>
					<span class="text-slate-500">tag</span>
					<span class="font-mono text-slate-200">{imageTag}</span>
				</div>
				<div class="text-[11px] text-slate-500">
					ready {formatRelative(project.lastReadyAt)}
					{#if project.lastProvisionedAt}
						· built {formatRelative(project.lastProvisionedAt)}
					{/if}
				</div>
			</div>
		{/if}
	</td>

	<!-- Visits -->
	<td class="px-3 py-3 align-top text-sm text-slate-300">
		{#if summary}
			<div class="flex flex-col">
				<span class="font-medium">{summary.today ?? 0} today</span>
				<span class="text-[11px] text-slate-500">{summary.last7d ?? 0} / 7d</span>
			</div>
		{:else}
			<span class="text-slate-500">—</span>
		{/if}
	</td>

	<!-- Actions -->
	<td class="px-3 py-3 align-top">
		{#if isShowcase}
			{#if project.enabled && project.publicUrl}
				<a class="btn btn-ghost btn-sm" href={project.publicUrl} target="_blank" rel="noopener">
					Open
				</a>
			{:else}
				<span class="text-xs text-slate-500">{project.enabled ? 'no URL' : 'disabled'}</span>
			{/if}
		{:else}
			{#if project.enabled}
			<div class="flex flex-wrap items-center gap-1.5">
				<button
					type="button"
					class="btn btn-primary btn-sm"
					disabled={actionsLocked || fleetState === 'ready' || !project.enabled}
					title={fleetState === 'ready' ? 'Already running — use Redeploy' : 'Wake the project'}
					onclick={() => runAction('deploy')}
				>
					{#if busy === 'deploy'}
						<span
							class="animate-spin-slow inline-block h-3 w-3 rounded-full border-2 border-slate-900 border-t-transparent"
						></span>
					{/if}
					Deploy
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={actionsLocked || !project.enabled}
					title="Rebuild and restart"
					onclick={() => runAction('redeploy')}
				>
					{#if busy === 'redeploy'}
						<span
							class="animate-spin-slow inline-block h-3 w-3 rounded-full border-2 border-slate-400 border-t-transparent"
						></span>
					{/if}
					Redeploy
				</button>
				<button
					type="button"
					class="btn btn-danger btn-sm"
					disabled={actionsLocked || !project.enabled}
					title="Stop and release the warm slot (volumes and DB kept)"
					onclick={() => confirm('teardown')}
				>
					Teardown
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					disabled={actionsLocked || !project.enabled}
					title="Drop and recreate the demo database, then redeploy"
					onclick={() => confirm('reset-db')}
				>
					Reset DB
				</button>
				<button
					type="button"
					class="btn btn-ghost btn-sm"
					onclick={() => onLogs?.(project.slug)}
					title="Stream fleet progress and container logs"
				>
					Logs
				</button>
				{#if project.publicUrl}
					<a class="btn btn-ghost btn-sm" href={project.publicUrl} target="_blank" rel="noopener">
						Open
					</a>
				{/if}
			</div>
			{:else}
				<span class="text-xs text-slate-500">disabled in the fleet registry</span>
			{/if}
		{/if}
		{#if notice}
			<p class="mt-1 text-[11px] text-emerald-300/90">{notice}</p>
		{/if}
		{#if error}
			<p class="mt-1 max-w-[16rem] text-[11px] text-red-300">{error}</p>
		{/if}
	</td>
</tr>

{#if expanded}
	<tr class="bg-slate-900/40">
		<td colspan={columns} class="px-4 py-4">
			<div class="space-y-3">
				{#if summary}
					<div class="flex flex-wrap gap-2">
						{#each summary.topCountries ?? [] as c}
							<span
								class="inline-flex items-center gap-1.5 rounded-full bg-slate-800/70 px-2.5 py-1 text-xs text-slate-300 ring-1 ring-slate-700"
							>
								<CountryFlag code={c.code} name={c.name ?? undefined} size={14} />
								{c.name ?? c.code}
								<span class="text-slate-500">{c.count}</span>
							</span>
						{/each}
					</div>
				{/if}

				<div class="table-scroll rounded-xl border border-slate-800/60">
					<table class="w-full text-sm">
						<thead class="bg-slate-900/60 text-xs uppercase tracking-wide text-slate-400">
							<tr>
								<th class="px-3 py-2 text-left">Time</th>
								<th class="px-3 py-2 text-left">IP</th>
								<th class="px-3 py-2 text-left">Country</th>
								<th class="px-3 py-2 text-left">Path</th>
								<th class="px-3 py-2 text-left">Status</th>
								<th class="px-3 py-2 text-left">User Agent</th>
							</tr>
						</thead>
						<tbody>
							{#if visitsLoading}
								{#each Array(4) as _}
									<tr>
										<td colspan="6" class="px-3 py-3">
											<div class="skeleton h-4 w-full"></div>
										</td>
									</tr>
								{/each}
							{:else if visits.length === 0}
								<tr>
									<td colspan="6" class="px-3 py-6 text-center text-slate-500">
										No visits yet — the fleet writes to /host/fleet/logs/access/{project.slug}.log
									</td>
								</tr>
							{:else}
								{#each visits as v (v.id ?? `${v.ts}-${v.ip}-${v.path}`)}
									<tr class="border-t border-slate-800/40">
										<td class="whitespace-nowrap px-3 py-2 text-xs text-slate-400">
											{new Date(v.ts ?? Date.now()).toLocaleString()}
										</td>
										<td class="px-3 py-2 font-mono text-xs text-slate-300">
											{v.ip}
											{#if isPrivateIp(v.ip)}
												<span
													class="ml-1 inline-flex items-center rounded bg-amber-500/15 px-1.5 py-0.5 text-[9px] font-semibold text-amber-300 ring-1 ring-amber-500/30"
													title="Local/proxy address. Cloudflare only forwards the visitor IP when X-Forwarded-For is trusted."
													>local</span
												>
											{/if}
										</td>
										<td class="px-3 py-2">
											<span class="inline-flex items-center gap-1.5">
												<CountryFlag
													code={v.country_code}
													name={v.country_name ?? undefined}
													size={14}
												/>
												<span class="text-xs text-slate-300">{v.country_name ?? v.country_code ?? '—'}</span>
											</span>
										</td>
										<td class="max-w-[200px] truncate px-3 py-2 text-xs text-slate-300">
											{v.path ?? '/'}
										</td>
										<td class="px-3 py-2 text-xs text-slate-300">{v.status ?? '—'}</td>
										<td class="max-w-[240px] truncate px-3 py-2 text-xs text-slate-500">
											{v.user_agent ?? ''}
										</td>
									</tr>
								{/each}
							{/if}
						</tbody>
					</table>
				</div>

				{#if visits.length > 0 && visits.every((v) => isPrivateIp(v.ip))}
					<p class="text-xs text-slate-500">
						All IPs above are local/proxy addresses (Cloudflare tunnel + fleet proxy hop).
					</p>
				{/if}

				{#if visitsTotal > visitsPageSize}
					<div class="flex items-center justify-between text-xs text-slate-400">
						<span>Page {visitsPage} of {totalPages} · {visitsTotal} visits</span>
						<div class="flex gap-2">
							<button
								type="button"
								class="btn btn-ghost btn-sm"
								disabled={visitsPage <= 1 || visitsLoading}
								onclick={() => loadVisits(visitsPage - 1)}
							>
								Prev
							</button>
							<button
								type="button"
								class="btn btn-ghost btn-sm"
								disabled={visitsPage >= totalPages || visitsLoading}
								onclick={() => loadVisits(visitsPage + 1)}
							>
								Next
							</button>
						</div>
					</div>
				{/if}
			</div>
		</td>
	</tr>
{/if}

{#if confirmAction}
	<div
		class="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm"
		role="dialog"
		aria-modal="true"
		aria-label={`Confirm ${ACTION_LABEL[confirmAction]} for ${project.name}`}
	>
		<div class="glass-strong mx-4 w-full max-w-md rounded-2xl p-6">
			<h3 class="text-lg font-bold text-slate-100">
				{ACTION_LABEL[confirmAction]} {project.name}?
			</h3>
			{#if confirmAction === 'teardown'}
				<p class="mt-2 text-sm text-slate-400">
					The fleet runs <code>compose down</code> and releases the warm slot. Volumes and the
					database are kept; the project can be deployed again at any time.
				</p>
			{:else}
				<p class="mt-2 text-sm text-red-300">
					Destructive: the fleet drops and recreates this project's database, then rebuilds and
					redeploys. All demo data is lost.
				</p>
			{/if}
			<div class="mt-5 flex justify-end gap-2">
				<button type="button" class="btn btn-ghost" onclick={() => (confirmAction = null)}>
					Cancel
				</button>
				<button
					type="button"
					class="btn btn-danger"
					disabled={busy !== null}
					onclick={confirmAndRun}
				>
					Confirm {ACTION_LABEL[confirmAction]}
				</button>
			</div>
		</div>
	</div>
{/if}
