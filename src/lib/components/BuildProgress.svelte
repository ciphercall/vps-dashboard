<script lang="ts">
	import { onDestroy, onMount, untrack } from 'svelte';
	import { RotateCcw, X } from 'lucide-svelte';
	import StatusBadge from './StatusBadge.svelte';
	import QueueBadge from './QueueBadge.svelte';
	import { formatRelative, shortRef } from '$lib/format';
	import type { FleetStateEvent, Project } from '$lib/types';

	interface Props {
		slug: string | null;
		project?: Project | null;
		onClose: () => void;
		onChanged?: () => void;
	}
	let { slug, project = null, onClose, onChanged }: Props = $props();

	const PHASES = ['queued', 'provisioning', 'building', 'starting', 'ready'];

	interface Entry {
		ts: number;
		state: string;
		message: string;
	}

	let fleetState = $state('unknown');
	let message = $state('');
	let queuePosition = $state<number | null>(null);
	let lastError = $state<string | null>(null);
	let connected = $state(false);
	let entries = $state<Entry[]>([]);
	let logs = $state('');
	let logsLoading = $state(false);
	let logsError = $state<string | null>(null);
	let retrying = $state(false);
	let actionError = $state<string | null>(null);
	let startedAt = $state<number | null>(null);
	let estimated = $state(180);
	let now = $state(Date.now());
	let streamKey = $state(0);

	let source: EventSource | null = null;

	const phaseIndex = $derived(PHASES.indexOf(fleetState));
	const isError = $derived(fleetState === 'error');
	const isReady = $derived(fleetState === 'ready');
	const isIdle = $derived(
		fleetState === 'idle' || fleetState === 'cold' || fleetState === 'showcase'
	);
	const elapsedSec = $derived(
		startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000))
	);
	const progressPct = $derived.by(() => {
		if (isReady || isError) return 100;
		const time = estimated > 0 ? elapsedSec / estimated : 0;
		if (phaseIndex >= 0 && PHASES.length > 1) {
			const step = (phaseIndex + 1) / PHASES.length;
			return Math.min(95, Math.round(Math.max(step * 100 - 40, time * 100)));
		}
		return Math.min(95, Math.round(time * 100));
	});
	const title = $derived(project?.name ?? slug ?? 'Project');

	function closeStream() {
		if (source) {
			try {
				source.close();
			} catch {
				/* already closed */
			}
			source = null;
		}
		connected = false;
	}

	function openStream(target: string) {
		closeStream();
		const es = new EventSource(`/api/projects/${encodeURIComponent(target)}/events`);
		source = es;
		es.onopen = () => {
			connected = true;
		};
		es.onerror = () => {
			connected = false;
		};
		es.addEventListener('state', (event: MessageEvent) => {
			let payload: FleetStateEvent | null = null;
			try {
				payload = JSON.parse(event.data) as FleetStateEvent;
			} catch {
				payload = null;
			}
			if (!payload) return;
			const next = String(payload.state ?? 'unknown');
			const nextMessage = String(payload.message ?? '');
			const previous = entries.length ? entries[entries.length - 1] : null;
			fleetState = next;
			message = nextMessage;
			queuePosition = payload.queuePosition ?? null;
			lastError = payload.lastError ?? null;
			if (
				typeof payload.estimatedBuildSeconds === 'number' &&
				payload.estimatedBuildSeconds > 0
			) {
				estimated = payload.estimatedBuildSeconds;
			}
			if (!previous || previous.state !== next || previous.message !== nextMessage) {
				entries = [...entries.slice(-199), { ts: Date.now(), state: next, message: nextMessage }];
			}
			// The fleet stream stays open; the drawer stops following once the
			// project is browsable (or has failed) so no socket is left dangling.
			if (next === 'ready' || next === 'error') {
				closeStream();
				if (next === 'error') void loadLogs(target);
			}
		});
	}

	async function loadLogs(target: string | null = slug) {
		if (!target) return;
		logsLoading = true;
		logsError = null;
		try {
			const res = await fetch(`/api/projects/${encodeURIComponent(target)}/logs?tail=200`, {
				headers: { Accept: 'text/plain' }
			});
			const text = await res.text();
			if (!res.ok) throw new Error(text.trim() || `logs unavailable (HTTP ${res.status})`);
			logs = text;
		} catch (err) {
			logsError = (err as Error)?.message ?? 'logs unavailable';
			logs = '';
		} finally {
			logsLoading = false;
		}
	}

	async function retry() {
		if (!slug) return;
		retrying = true;
		actionError = null;
		try {
			const res = await fetch(`/api/projects/${encodeURIComponent(slug)}/redeploy`, {
				method: 'POST',
				headers: { 'Content-Type': 'application/json' },
				body: '{}'
			});
			const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
			if (!res.ok || data?.ok === false) {
				throw new Error(data?.error ?? `retry failed (HTTP ${res.status})`);
			}
			startedAt = Date.now();
			lastError = null;
			streamKey += 1;
			onChanged?.();
		} catch (err) {
			actionError = (err as Error)?.message ?? 'retry failed';
		} finally {
			retrying = false;
		}
	}

	// One stream per slug (and per explicit retry). `untrack` keeps the project
	// prop out of the dependency set so the page's 10 s refresh does not restart
	// the stream.
	$effect(() => {
		const target = slug;
		if (!target || streamKey < 0) return;
		const estimate = untrack(() => project?.estimatedBuildSeconds ?? 180);

		fleetState = 'unknown';
		message = '';
		queuePosition = null;
		lastError = null;
		entries = [];
		logs = '';
		logsError = null;
		actionError = null;
		connected = false;
		startedAt = Date.now();
		estimated = estimate > 0 ? estimate : 180;

		openStream(target);
		void loadLogs(target);

		return () => closeStream();
	});

	onMount(() => {
		const timer = setInterval(() => {
			now = Date.now();
		}, 1000);
		return () => clearInterval(timer);
	});

	onDestroy(() => closeStream());

	function phaseClass(index: number): string {
		if (isError) {
			return index <= Math.max(phaseIndex, 0)
				? 'bg-red-500/20 text-red-300'
				: 'bg-slate-800/60 text-slate-500';
		}
		if (index < phaseIndex) return 'bg-emerald-400/15 text-emerald-300';
		if (index === phaseIndex) return 'bg-cyan-400/20 text-cyan-200';
		return 'bg-slate-800/60 text-slate-500';
	}
</script>

{#if slug}
	<div class="fixed inset-0 z-50">
		<button
			type="button"
			class="absolute inset-0 h-full w-full cursor-default bg-slate-950/70 backdrop-blur-sm"
			aria-label="Close the log drawer"
			onclick={onClose}
		></button>

		<aside
			class="absolute inset-y-0 right-0 flex w-full max-w-2xl flex-col border-l border-slate-800/70 bg-slate-950/95 shadow-2xl"
			aria-label="Project log drawer"
		>
			<!-- header -->
			<div class="flex items-start justify-between gap-3 border-b border-slate-800/60 px-5 py-4">
				<div class="min-w-0">
					<div class="flex flex-wrap items-center gap-2">
						<h2 class="truncate text-lg font-semibold text-slate-100">{title}</h2>
						<StatusBadge status={fleetState} />
						<QueueBadge state={fleetState} position={queuePosition} />
					</div>
					<div class="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-slate-500">
						<span class="font-mono">{slug}</span>
						<span
							class="inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 font-semibold ring-1 {connected
								? 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'
								: 'bg-slate-400/10 text-slate-400 ring-slate-400/30'}"
						>
							<span
								class="h-1.5 w-1.5 rounded-full {connected ? 'bg-emerald-400' : 'bg-slate-500'}"
							></span>
							{connected ? 'streaming' : 'stream closed'}
						</span>
						{#if project?.currentImageTag}
							<span class="font-mono">img {shortRef(project.currentImageTag, 16)}</span>
						{/if}
						{#if project?.lastBuildSha}
							<span class="font-mono">sha {shortRef(project.lastBuildSha)}</span>
						{/if}
						{#if project?.lastReadyAt}
							<span>ready {formatRelative(project.lastReadyAt)}</span>
						{/if}
					</div>
				</div>
				<div class="flex shrink-0 items-center gap-2">
					{#if project?.publicUrl}
						<a class="btn btn-ghost btn-sm" href={project.publicUrl} target="_blank" rel="noopener">
							Open
						</a>
					{/if}
					<button type="button" class="btn btn-ghost btn-sm" onclick={onClose} aria-label="Close">
						<X class="h-4 w-4" />
					</button>
				</div>
			</div>

			<div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
				<!-- phase stepper -->
				<div class="flex flex-wrap items-center gap-1.5">
					{#each PHASES as phase, index (phase)}
						<span
							class="rounded-full px-2.5 py-1 text-[11px] font-semibold capitalize {phaseClass(index)}"
						>
							{phase}
						</span>
						{#if index < PHASES.length - 1}
							<span class="text-slate-700">-&gt;</span>
						{/if}
					{/each}
					{#if isIdle}
						<span
							class="rounded-full bg-slate-500/10 px-2.5 py-1 text-[11px] font-semibold text-slate-400"
						>
							{fleetState}
						</span>
					{/if}
				</div>

				<!-- progress -->
				<div>
					<div class="mb-1 flex items-center justify-between text-[11px] text-slate-400">
						<span class="truncate">{message || 'Waiting for the fleet...'}</span>
						<span class="ml-2 shrink-0 font-mono">{elapsedSec}s / ~{estimated}s</span>
					</div>
					<div class="h-2 w-full overflow-hidden rounded-full bg-slate-800/70">
						<div
							class="h-full rounded-full transition-all duration-500 {isError
								? 'bg-red-500/80'
								: 'bg-gradient-to-r from-cyan-400 to-indigo-500'}"
							style="width: {progressPct}%"
						></div>
					</div>
				</div>

				<!-- error + retry -->
				{#if isError}
					<div
						class="rounded-xl border border-red-500/30 bg-red-500/10 px-3 py-2 text-sm text-red-200"
					>
						<p class="font-semibold">Deploy failed</p>
						<p class="mt-1 break-words text-xs text-red-300/90">
							{lastError ?? project?.lastError ?? message ?? 'see the container logs below'}
						</p>
						<button
							type="button"
							class="btn btn-danger btn-sm mt-2"
							disabled={retrying}
							onclick={retry}
						>
							<RotateCcw class="h-3.5 w-3.5" />
							{retrying ? 'Retrying...' : 'Retry redeploy'}
						</button>
						{#if actionError}
							<p class="mt-1 text-xs text-red-300">{actionError}</p>
						{/if}
					</div>
				{/if}

				{#if isReady}
					<div
						class="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-sm text-emerald-200"
					>
						Project is ready - open it at
						{#if project?.publicUrl}
							<a class="underline" href={project.publicUrl} target="_blank" rel="noopener">
								{project.publicUrl}
							</a>
						{:else}
							its public hostname
						{/if}
					</div>
				{/if}

				<!-- state transitions -->
				<div>
					<h3 class="mb-1 text-xs font-semibold uppercase tracking-wide text-slate-500">
						Fleet events
					</h3>
					<div
						class="max-h-56 space-y-1 overflow-y-auto rounded-lg border border-slate-800/60 bg-slate-900/40 p-2"
					>
						{#if entries.length === 0}
							<div class="px-2 py-4 text-center text-xs text-slate-500">
								Waiting for the first event...
							</div>
						{:else}
							{#each entries as entry, index (index)}
								<div class="flex gap-2 text-xs">
									<span class="whitespace-nowrap text-slate-500">
										{new Date(entry.ts).toLocaleTimeString()}
									</span>
									<span class="w-24 shrink-0 text-slate-400">{entry.state}</span>
									<span class="text-slate-300">{entry.message}</span>
								</div>
							{/each}
						{/if}
					</div>
				</div>

				<!-- container logs -->
				<div>
					<div class="mb-1 flex items-center justify-between">
						<h3 class="text-xs font-semibold uppercase tracking-wide text-slate-500">
							Container logs (tail 200)
						</h3>
						<div class="flex items-center gap-2">
							<button
								type="button"
								class="btn btn-ghost btn-sm"
								disabled={logsLoading}
								onclick={() => loadLogs()}
							>
								{logsLoading ? 'Loading...' : 'Refresh'}
							</button>
							{#if slug}
								<a
									class="btn btn-ghost btn-sm"
									href="/api/projects/{encodeURIComponent(slug)}/logs?tail=500&download=1"
									download
								>
									Download
								</a>
							{/if}
						</div>
					</div>
					{#if logsError}
						<p
							class="rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200"
						>
							{logsError}
						</p>
					{:else}
						<pre
							class="max-h-72 overflow-auto rounded-lg border border-slate-800/60 bg-slate-950/80 p-3 font-mono text-[11px] leading-relaxed text-slate-300">{logs ||
								(logsLoading
									? 'Loading logs...'
									: 'No log output yet - the project has not started a container.')}</pre>
					{/if}
				</div>
			</div>
		</aside>
	</div>
{/if}
