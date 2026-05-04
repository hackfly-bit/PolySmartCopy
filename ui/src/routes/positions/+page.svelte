<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { fetchJson } from '$lib/api';
  import SummaryCard from '$lib/components/cards/SummaryCard.svelte';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  type PositionFilterStatus = 'active' | 'closed' | 'all';

  interface PositionItem {
    id: number;
    marketId: string;
    side: string;
    entryPrice: number;
    size: number;
    status: string;
    conditionId: string | null;
    tokenId: string | null;
    orderId: number | null;
    closedAt: string | null;
    exitReason: string | null;
    closedPnlUsd: number | null;
    outcome: string | null;
    createdAt: string | null;
    updatedAt: string | null;
  }

  interface PositionsResponse {
    data: PositionItem[];
    summary: {
      total: number;
      active: number;
      closed: number;
      grossSize: number;
      pnlUsd: number;
    };
  }

  let tab = $state<PositionFilterStatus>('active');
  let marketId = $state('');
  let side = $state('');
  let limit = $state(50);
  let loading = $state(true);
  let errorMessage = $state('');
  let response = $state<PositionsResponse | null>(null);
  let timer: ReturnType<typeof setInterval> | null = null;
  const REFRESH_MS = 5000;

  async function loadPositions(): Promise<void> {
    try {
      const params = new URLSearchParams();
      params.set('status', tab);
      params.set('limit', String(limit));
      if (marketId.trim()) params.set('marketId', marketId.trim());
      if (side.trim()) params.set('side', side.trim().toUpperCase());

      response = await fetchJson<PositionsResponse>(`/internal/positions?${params.toString()}`);
      errorMessage = '';
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  function restartAutoRefresh(): void {
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      void loadPositions();
    }, REFRESH_MS);
  }

  function formatCurrency(value: number): string {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 2,
    }).format(value || 0);
  }

  function statusVariant(value: string): 'success' | 'warning' | 'danger' | 'info' | 'neutral' {
    if (value === 'open' || value === 'filled') return 'success';
    if (value === 'pending') return 'warning';
    if (value === 'closed' || value === 'cancelled') return 'info';
    return 'neutral';
  }

  function sideVariant(value: string): 'success' | 'danger' {
    return value.toUpperCase() === 'BUY' ? 'success' : 'danger';
  }

  onMount(() => {
    void loadPositions();
    restartAutoRefresh();
  });

  onDestroy(() => {
    if (timer) clearInterval(timer);
  });
</script>

<main class="grid gap-6">
  <header class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle">
    <div class="flex items-center gap-4">
      <div class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" class="text-[#12131a]">
          <path d="M3 13h2v8H3v-8zm4-5h2v13H7V8zm4-5h2v18h-2V3zm4 8h2v10h-2V11zm4-3h2v13h-2V8z" fill="currentColor"/>
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Position</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Posisi aktif dan selesai untuk monitoring exposure</p>
      </div>
    </div>
    <div class="flex gap-2 flex-wrap">
      {#each [['active', 'Active'], ['closed', 'Closed'], ['all', 'All']] as [t, label]}
        <button class="px-3 py-2 rounded-soft font-label text-[13px] cursor-pointer transition-all duration-150 {tab === t ? 'border-accent-primary bg-accent-primary text-accent-text font-semibold' : 'border border-border-subtle bg-elevated text-text-secondary hover:text-text-primary hover:border-border-active'}" onclick={() => { tab = t as PositionFilterStatus; void loadPositions(); }}>{label}</button>
      {/each}
    </div>
  </header>

  {#if response}
    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <SummaryCard title="Total Positions" value={String(response.summary.total)} subtitle={`Tab ${tab}`} badgeLabel="positions" badgeVariant="info" />
      <SummaryCard title="Active" value={String(response.summary.active)} subtitle="Open + Pending" badgeLabel="active" badgeVariant="success" />
      <SummaryCard title="Closed" value={String(response.summary.closed)} subtitle="Closed + Cancelled + Filled" badgeLabel="closed" badgeVariant="neutral" />
      <SummaryCard title="PnL Closed" value={formatCurrency(response.summary.pnlUsd)} subtitle={`Gross size ${response.summary.grossSize.toFixed(2)}`} badgeLabel={response.summary.pnlUsd >= 0 ? 'positive' : 'negative'} badgeVariant={response.summary.pnlUsd >= 0 ? 'success' : 'danger'} />
    </section>
  {/if}

  <section class="border border-border-subtle rounded-soft bg-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
    <label class="grid gap-1 text-text-secondary text-[13px] font-label">
      Market ID
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" bind:value={marketId} placeholder="condition_id / market_id" />
    </label>
    <label class="grid gap-1 text-text-secondary text-[13px] font-label">
      Side
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" bind:value={side} placeholder="BUY / SELL" />
    </label>
    <label class="grid gap-1 text-text-secondary text-[13px] font-label">
      Limit
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" type="number" min="1" max="200" bind:value={limit} />
    </label>
    <div class="flex items-end">
      <button class="w-full border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-label text-[13px] cursor-pointer hover:bg-highest transition-colors duration-150" onclick={() => void loadPositions()}>Apply Filter</button>
    </div>
  </section>

  {#if loading}
    <section class="border border-border-subtle rounded-soft bg-surface p-4">
      <p class="text-text-secondary">Memuat data posisi...</p>
    </section>
  {:else if errorMessage}
    <section class="border border-danger rounded-soft bg-surface p-4">
      <p class="text-danger">Gagal memuat posisi: {errorMessage}</p>
    </section>
  {:else if response}
    <section class="border border-border-subtle rounded-soft bg-surface p-4 overflow-x-auto">
      <table class="w-full border-collapse min-w-[980px]">
        <thead>
          <tr>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">ID</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Market</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Side</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Status</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Entry</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Size</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">PnL</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Outcome</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pt-0">Updated</th>
          </tr>
        </thead>
        <tbody>
          {#if response.data.length === 0}
            <tr><td colspan="9" class="text-text-secondary text-[13px] py-4">Belum ada data posisi untuk filter saat ini.</td></tr>
          {:else}
            {#each response.data as item}
              <tr class="border-b border-border-subtle last:border-b-0">
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.id}</td>
                <td class="py-2 pr-3">
                  <strong class="text-text-primary text-[13px] font-body">{item.marketId}</strong>
                  <span class="block text-[11px] text-text-muted font-mono">{item.conditionId || item.tokenId || '-'}</span>
                </td>
                <td class="py-2 pr-3"><StatusBadge label={item.side} variant={sideVariant(item.side)} /></td>
                <td class="py-2 pr-3"><StatusBadge label={item.status} variant={statusVariant(item.status)} /></td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.entryPrice}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.size}</td>
                <td class="py-2 pr-3 text-[13px] font-mono font-semibold {(item.closedPnlUsd || 0) >= 0 ? 'text-success' : 'text-danger'}">{formatCurrency(item.closedPnlUsd || 0)}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.outcome || '-'}</td>
                <td class="py-2 text-text-muted text-[12px] font-mono">{item.updatedAt || item.createdAt || '-'}</td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </section>
  {/if}
</main>