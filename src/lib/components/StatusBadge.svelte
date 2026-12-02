<script lang="ts">
	interface Props {
		status: string;
		pulse?: boolean;
	}
	let { status, pulse = true }: Props = $props();

	const normalized = $derived((status ?? '').toLowerCase());

	/**
	 * Fleet states: cold | queued | provisioning | building | starting | ready |
	 * idle | stopping | error | showcase. The legacy awake/asleep/warming names
	 * stay mapped so older payloads still render.
	 */
	const config = $derived.by(() => {
		switch (normalized) {
			case 'ready':
			case 'awake':
				return {
					label: normalized === 'awake' ? status : 'ready',
					dot: 'bg-emerald-400',
					text: 'text-emerald-300',
					ring: 'ring-emerald-400/30',
					bg: 'bg-emerald-400/10',
					live: true
				};
			case 'cold':
				return {
					label: 'cold',
					dot: 'bg-sky-400',
					text: 'text-sky-300',
					ring: 'ring-sky-400/30',
					bg: 'bg-sky-400/10',
					live: false
				};
			case 'queued':
				return {
					label: 'queued',
					dot: 'bg-amber-400',
					text: 'text-amber-300',
					ring: 'ring-amber-400/30',
					bg: 'bg-amber-400/10',
					live: true
				};
			case 'provisioning':
			case 'warming':
				return {
					label: normalized === 'warming' ? status : 'provisioning',
					dot: 'bg-yellow-400',
					text: 'text-yellow-300',
					ring: 'ring-yellow-400/30',
					bg: 'bg-yellow-400/10',
					live: true
				};
			case 'building':
				return {
					label: 'building',
					dot: 'bg-orange-400',
					text: 'text-orange-300',
					ring: 'ring-orange-400/30',
					bg: 'bg-orange-400/10',
					live: true
				};
			case 'starting':
				return {
					label: 'starting',
					dot: 'bg-cyan-400',
					text: 'text-cyan-300',
					ring: 'ring-cyan-400/30',
					bg: 'bg-cyan-400/10',
					live: true
				};
			case 'idle':
			case 'asleep':
				return {
					label: normalized === 'asleep' ? status : 'idle',
					dot: 'bg-slate-400',
					text: 'text-slate-300',
					ring: 'ring-slate-400/30',
					bg: 'bg-slate-400/10',
					live: false
				};
			case 'stopping':
				return {
					label: 'stopping',
					dot: 'bg-orange-400',
					text: 'text-orange-300',
					ring: 'ring-orange-400/30',
					bg: 'bg-orange-400/10',
					live: true
				};
			case 'error':
				return {
					label: 'error',
					dot: 'bg-red-400',
					text: 'text-red-300',
					ring: 'ring-red-400/30',
					bg: 'bg-red-400/10',
					live: false
				};
			case 'showcase':
				return {
					label: 'showcase',
					dot: 'bg-violet-400',
					text: 'text-violet-300',
					ring: 'ring-violet-400/30',
					bg: 'bg-violet-400/10',
					live: false
				};
			case 'n/a':
				return {
					label: 'always-on',
					dot: 'bg-cyan-400',
					text: 'text-cyan-300',
					ring: 'ring-cyan-400/30',
					bg: 'bg-cyan-400/10',
					live: false
				};
			default:
				return {
					label: status || 'unknown',
					dot: 'bg-slate-500',
					text: 'text-slate-400',
					ring: 'ring-slate-500/30',
					bg: 'bg-slate-500/10',
					live: false
				};
		}
	});
</script>

<span
	class="inline-flex items-center gap-2 rounded-full px-2.5 py-1 text-xs font-semibold ring-1 {config.bg} {config.text} {config.ring}"
>
	<span class="relative flex h-2 w-2">
		{#if pulse && config.live}
			<span class="absolute inline-flex h-full w-full animate-ping rounded-full {config.dot} opacity-60"
			></span>
		{/if}
		<span class="relative inline-flex h-2 w-2 rounded-full {config.dot}"></span>
	</span>
	{config.label}
</span>
