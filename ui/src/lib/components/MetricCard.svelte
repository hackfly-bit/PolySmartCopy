<script lang="ts">
  import Sparkline from '$lib/components/Sparkline.svelte';
  import TrendIndicator from '$lib/components/TrendIndicator.svelte';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  type Variant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

  interface Props {
    title: string;
    value: string;
    subtitle?: string;
    badgeLabel?: string;
    badgeVariant?: Variant;
    sparklineData?: number[];
    trendCurrent?: number;
    trendPrevious?: number;
    trendFormat?: 'number' | 'currency' | 'percent';
    accentColor?: string;
  }

  let {
    title,
    value,
    subtitle = '',
    badgeLabel,
    badgeVariant = 'neutral',
    sparklineData = [],
    trendCurrent,
    trendPrevious,
    trendFormat = 'number',
    accentColor = 'currentColor',
  }: Props = $props();

  function getSparklineColor(): string {
    if (!sparklineData || sparklineData.length < 2) return 'var(--color-text-muted)';
    const first = sparklineData[0];
    const last = sparklineData[sparklineData.length - 1];
    if (last > first) return 'var(--color-success)';
    if (last < first) return 'var(--color-danger)';
    return 'var(--color-info)';
  }
</script>

<article class="border border-border-subtle rounded-soft bg-surface p-4 flex flex-col gap-3 hover:border-border-active transition-colors duration-200">
  <div class="flex items-center justify-between gap-2">
    <p class="m-0 text-[13px] font-label text-text-secondary">{title}</p>
    {#if badgeLabel}
      <StatusBadge label={badgeLabel} variant={badgeVariant} />
    {/if}
  </div>

  <div class="flex items-end justify-between gap-3">
    <div class="flex-1 min-w-0">
      <p class="m-0 text-[28px] font-mono font-medium tracking-[-0.02em] text-text-primary leading-none">{value}</p>
      {#if subtitle}
        <p class="mt-1.5 mb-0 text-[12px] text-text-muted">{subtitle}</p>
      {/if}
    </div>

    {#if sparklineData.length >= 2}
      <div class="flex-shrink-0">
        <Sparkline data={sparklineData} width={72} height={32} color={getSparklineColor()} />
      </div>
    {/if}
  </div>

  {#if trendCurrent !== undefined && trendPrevious !== undefined}
    <div class="pt-2 border-t border-border-subtle">
      <TrendIndicator current={trendCurrent} previous={trendPrevious} format={trendFormat} />
    </div>
  {/if}
</article>
