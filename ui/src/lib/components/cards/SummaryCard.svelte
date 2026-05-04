<script lang="ts">
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  type Variant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

  interface Props {
    title: string;
    value: string;
    subtitle?: string;
    badgeLabel?: string;
    badgeVariant?: Variant;
  }

  let {
    title,
    value,
    subtitle = '',
    badgeLabel,
    badgeVariant = 'neutral',
  }: Props = $props();
</script>

<article class="border border-border-subtle rounded-soft bg-surface p-4">
  <div class="flex items-center justify-between gap-2">
    <p class="m-0 text-[13px] font-label text-text-secondary">{title}</p>
    {#if badgeLabel}
      <StatusBadge label={badgeLabel} variant={badgeVariant} />
    {/if}
  </div>
  <p class="mt-2 mb-0 text-[24px] font-mono font-medium tracking-[-0.02em] text-text-primary">{value}</p>
  {#if subtitle}
    <p class="mt-1 mb-0 text-[12px] text-text-muted">{subtitle}</p>
  {/if}
</article>
