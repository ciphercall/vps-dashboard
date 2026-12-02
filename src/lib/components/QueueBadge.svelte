<script lang="ts">
	interface Props {
		/** Fleet queue position (1-based) when the project is waiting for a build slot. */
		position?: number | null;
		/** Current fleet state; `queued` shows the badge even without a position. */
		state?: string | null;
		label?: string;
	}
	let { position = null, state = null, label = '' }: Props = $props();

	const queued = $derived(String(state ?? '').toLowerCase() === 'queued');
	const hasPosition = $derived(position !== null && position !== undefined && position > 0);
	const visible = $derived(queued || hasPosition);
	const text = $derived(
		label || (hasPosition ? `#${position} in queue` : queued ? 'queued' : '')
	);
</script>

{#if visible}
	<span
		class="inline-flex items-center gap-1 rounded-full bg-amber-400/10 px-2 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-400/30"
		title="Fleet build queue position — the project wakes as soon as a build slot frees up"
	>
		<span class="h-1.5 w-1.5 animate-pulse rounded-full bg-amber-400"></span>
		{text}
	</span>
{/if}
