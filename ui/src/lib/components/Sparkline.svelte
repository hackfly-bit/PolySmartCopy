<script lang="ts">
  interface Props {
    data: number[];
    width?: number;
    height?: number;
    color?: string;
    showDot?: boolean;
  }

  let {
    data,
    width = 80,
    height = 24,
    color = 'currentColor',
    showDot = false,
  }: Props = $props();

  function buildPath(values: number[]): string {
    if (values.length < 2) return '';
    const min = Math.min(...values);
    const max = Math.max(...values);
    const range = max - min || 1;
    const padding = 2;
    const w = width - padding * 2;
    const h = height - padding * 2;
    const points = values.map((v, i) => {
      const x = padding + (i / (values.length - 1)) * w;
      const y = padding + h - ((v - min) / range) * h;
      return `${x},${y}`;
    });
    return `M ${points.join(' L ')}`;
  }

  function lastValue(): number {
    return data.length > 0 ? data[data.length - 1] : 0;
  }

  function trendDirection(): 'up' | 'down' | 'neutral' {
    if (data.length < 2) return 'neutral';
    const first = data[0];
    const last = data[data.length - 1];
    if (last > first) return 'up';
    if (last < first) return 'down';
    return 'neutral';
  }
</script>

<div class="inline-flex items-center gap-1">
  {#if data.length >= 2}
    <svg
      width={width}
      height={height}
      class="flex-shrink-0"
      role="img"
      aria-label="Trend sparkline"
    >
      <path
        d={buildPath(data)}
        fill="none"
        stroke={color}
        stroke-width="1.5"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
      {#if showDot}
        <circle
          cx={width - 2}
          cy={2 + (height - 4) * (1 - (lastValue() - Math.min(...data)) / (Math.max(...data) - Math.min(...data) || 1))}
          r="2"
          fill={color}
        />
      {/if}
    </svg>
  {:else}
    <span class="text-text-muted text-[11px]">—</span>
  {/if}
</div>
