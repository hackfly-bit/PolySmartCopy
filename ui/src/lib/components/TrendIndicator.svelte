<script lang="ts">
  type Direction = 'up' | 'down' | 'neutral';

  interface Props {
    current: number;
    previous: number;
    format?: 'number' | 'currency' | 'percent';
    showValue?: boolean;
  }

  let {
    current,
    previous,
    format = 'number',
    showValue = true,
  }: Props = $props();

  function getDirection(): Direction {
    if (current > previous) return 'up';
    if (current < previous) return 'down';
    return 'neutral';
  }

  function getChange(): number {
    if (previous === 0) return current > 0 ? 100 : 0;
    return ((current - previous) / previous) * 100;
  }

  function formatValue(val: number): string {
    switch (format) {
      case 'currency':
        return new Intl.NumberFormat('en-US', {
          style: 'currency',
          currency: 'USD',
          maximumFractionDigits: 0,
        }).format(val);
      case 'percent':
        return `${val.toFixed(1)}%`;
      default:
        return new Intl.NumberFormat('en-US').format(Math.round(val));
    }
  }

  const direction = $derived(getDirection());
  const change = $derived(getChange());
  const isPositiveGood = true;
</script>

<div class="inline-flex items-center gap-1.5">
  <span
    class="inline-flex items-center gap-0.5 text-[12px] font-mono font-medium {direction === 'up' ? 'text-success' : direction === 'down' ? 'text-danger' : 'text-text-muted'}"
  >
    {#if direction === 'up'}
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <path d="M5 2L8 6H2L5 2Z" fill="currentColor" />
      </svg>
    {:else if direction === 'down'}
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <path d="M5 8L2 4H8L5 8Z" fill="currentColor" />
      </svg>
    {:else}
      <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
        <path d="M2 5H8M2 5L4 3M2 5L4 7" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" />
      </svg>
    {/if}
    {#if showValue}
      <span>{change >= 0 ? '+' : ''}{change.toFixed(1)}%</span>
    {/if}
  </span>
  {#if showValue}
    <span class="text-text-muted text-[11px] font-label">
      {formatValue(current)}
    </span>
  {/if}
</div>
