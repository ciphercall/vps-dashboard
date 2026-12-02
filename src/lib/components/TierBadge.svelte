<script lang="ts">
	interface Props {
		tier: string;
		pinned?: boolean;
	}
	let { tier, pinned = false }: Props = $props();

	const config = $derived.by(() => {
		switch ((tier ?? '').toLowerCase()) {
			case 'live':
				return {
					label: 'live',
					cls: 'bg-emerald-400/10 text-emerald-300 ring-emerald-400/30'
				};
			case 'demo':
				return {
					label: 'demo',
					cls: 'bg-cyan-400/10 text-cyan-300 ring-cyan-400/30'
				};
			case 'showcase':
				return {
					label: 'showcase',
					cls: 'bg-violet-400/10 text-violet-300 ring-violet-400/30'
				};
			default:
				return {
					label: tier || 'unknown',
					cls: 'bg-slate-500/10 text-slate-300 ring-slate-500/30'
				};
		}
	});
</script>

<span
	class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide ring-1 {config.cls}"
	title={pinned ? `${config.label} tier · pinned (always warm)` : `${config.label} tier`}
>
	{config.label}
	{#if pinned}
		<span class="text-[10px] opacity-70">·pinned</span>
	{/if}
</span>
