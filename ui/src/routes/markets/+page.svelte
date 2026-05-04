<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { API_BASE_URL, fetchJson } from '$lib/api';
  import SummaryCard from '$lib/components/cards/SummaryCard.svelte';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  type BadgeVariant = 'success' | 'warning' | 'neutral';

  interface MarketWalletTrader {
    walletId: number;
    walletName: string;
    walletAddress: string;
    tradeCount: number;
    totalVolume: number;
    lastTradedAt: string | null;
    buyCount: number;
    sellCount: number;
  }

  interface MarketItem {
    id: number;
    conditionId: string;
    slug: string | null;
    title: string | null;
    question: string | null;
    category: string | null;
    active: boolean;
    closed: boolean;
    tokenCount: number;
    activePositions: number;
    closedPositions: number;
    tradeCount: number;
    totalVolume: number;
    signalCount: number;
    avgSignalStrength: number;
    lastSyncedAt: string | null;
    wallets: MarketWalletTrader[];
  }

  interface MarketsResponse {
    data: MarketItem[];
    summary: {
      total: number;
      active: number;
      withPositions: number;
      withTrades: number;
      totalVolume: number;
    };
  }

  interface MarketDetailResponse {
    data: {
      market: {
        id: number;
        conditionId: string;
        slug: string | null;
        title: string | null;
        question: string | null;
        category: string | null;
        active: boolean;
        closed: boolean;
        tokenCount: number;
        lastSyncedAt: string | null;
        totalVolume: number;
        tradeCount: number;
        activeWalletCount: number;
      };
      signals: {
        signalCount: number;
        avgSignalStrength: number;
        totalSignalStrength: number;
        buySignals: number;
        sellSignals: number;
        uniqueSignalWallets: number;
        lastSignalAt: string | null;
      };
      orders: {
        orderCount: number;
        pendingOrders: number;
        openOrders: number;
        filledOrders: number;
        cancelledOrders: number;
        expiredOrders: number;
        totalOrderVolume: number;
        lastOrderAt: string | null;
      };
      executionLogs: {
        logCount: number;
        successLogs: number;
        errorLogs: number;
        lastLogAt: string | null;
      };
      wallets: MarketWalletTrader[];
    };
  }

  interface MarketWalletsResponse {
    data: MarketWalletTrader[];
    summary: {
      totalWallets: number;
      totalTrades: number;
      totalVolume: number;
      totalBuys: number;
      totalSells: number;
    };
  }

  let activeOnly = $state(true);
  let category = $state('');
  let market = $state('');
  let limit = $state(50);
  let loading = $state(true);
  let errorMessage = $state('');
  let lastRefreshedAt = $state('');
  let response = $state<MarketsResponse | null>(null);
  let selectedConditionId = $state('');
  let detailLoading = $state(false);
  let detailError = $state('');
  let detailData = $state<MarketDetailResponse['data'] | null>(null);
  let walletsData = $state<MarketWalletsResponse | null>(null);
  let syncLoading = $state(false);
  let syncMessage = $state('');
  let syncError = $state('');
  let timer: ReturnType<typeof setInterval> | null = null;
  const REFRESH_MS = 5000;

  async function loadMarkets(): Promise<void> {
    try {
      const params = new URLSearchParams();
      params.set('activeOnly', String(activeOnly));
      params.set('limit', String(limit));
      if (category.trim()) params.set('category', category.trim());
      if (market.trim()) params.set('market', market.trim());

      response = await fetchJson<MarketsResponse>(`/internal/markets?${params.toString()}`);
      errorMessage = '';
      lastRefreshedAt = new Date().toLocaleTimeString();
      if (selectedConditionId) {
        await loadMarketDetail(selectedConditionId, true);
      }
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  function restartAutoRefresh(): void {
    if (timer) clearInterval(timer);
    timer = setInterval(() => {
      void loadMarkets();
    }, REFRESH_MS);
  }

  function formatCurrency(value: number): string {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(value || 0);
  }

  function marketStatus(item: MarketItem): { label: string; variant: BadgeVariant } {
    if (item.active) return { label: 'active', variant: 'success' };
    if (item.closed) return { label: 'closed', variant: 'neutral' };
    return { label: 'inactive', variant: 'warning' };
  }

  function marketRows(): Array<MarketItem & { statusLabel: string; statusVariant: BadgeVariant }> {
    if (!response) return [];
    return response.data.map((item) => {
      const status = marketStatus(item);
      return { ...item, statusLabel: status.label, statusVariant: status.variant };
    });
  }

  function formatDateTime(value: string | null): string {
    if (!value) return '-';
    return new Date(value).toLocaleString();
  }

  function walletCount(item: MarketItem): number {
    return item.wallets?.length || 0;
  }

  function topWalletNames(item: MarketItem): string {
    const names = (item.wallets || []).slice(0, 2).map((wallet) => wallet.walletName);
    return names.length > 0 ? names.join(', ') : '-';
  }

  async function loadMarketDetail(conditionId: string, silent = false): Promise<void> {
    if (!silent) {
      detailLoading = true;
      detailError = '';
    }
    try {
      const [detail, wallets] = await Promise.all([
        fetchJson<MarketDetailResponse>(`/internal/markets/${encodeURIComponent(conditionId)}`),
        fetchJson<MarketWalletsResponse>(`/internal/markets/${encodeURIComponent(conditionId)}/wallets?limit=50`),
      ]);
      detailData = detail.data;
      walletsData = wallets;
    } catch (error) {
      detailError = error instanceof Error ? error.message : String(error);
      if (!silent) {
        detailData = null;
        walletsData = null;
      }
    } finally {
      if (!silent) {
        detailLoading = false;
      }
    }
  }

  async function toggleMarketDetail(conditionId: string): Promise<void> {
    if (selectedConditionId === conditionId) {
      selectedConditionId = '';
      detailData = null;
      walletsData = null;
      detailError = '';
      return;
    }

    selectedConditionId = conditionId;
    await loadMarketDetail(conditionId);
  }

  function marketDetailJsonUrl(conditionId: string): string {
    return `${API_BASE_URL}/internal/markets/${encodeURIComponent(conditionId)}`;
  }

  async function triggerMarketSync(): Promise<void> {
    syncLoading = true;
    syncMessage = '';
    syncError = '';
    try {
      const result = await fetchJson<{
        success: boolean;
        fetchedMarkets: number;
        syncedMarkets: number;
        syncedTokens: number;
        skippedMarkets: number;
        durationMs: number;
      }>('/internal/markets/sync', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      syncMessage = `Sync selesai: fetched ${result.fetchedMarkets}, synced markets ${result.syncedMarkets}, synced tokens ${result.syncedTokens}, skipped ${result.skippedMarkets} (${result.durationMs} ms)`;
      await loadMarkets();
    } catch (error) {
      syncError = error instanceof Error ? error.message : String(error);
    } finally {
      syncLoading = false;
    }
  }

  onMount(() => {
    void loadMarkets();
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
          <path d="M3 3h18v18H3V3zm2 2v14h14V5H5z" stroke="currentColor" stroke-width="2" fill="currentColor" opacity="0.2"/>
          <path d="M3 3h18v18H3V3zm2 2v14h14V5H5z" stroke="currentColor" stroke-width="2"/>
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Market</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Ringkasan market yang dipantau dan volume aktivitas</p>
      </div>
    </div>
    <div class="flex items-center gap-3">
      <div class="text-right">
        <p class="m-0 text-[12px] text-text-muted font-label">Last updated</p>
        <p class="mt-0.5 mb-0 text-[14px] text-text-primary font-mono">{lastRefreshedAt || '-'}</p>
      </div>
      <button
        class="px-3 py-2 rounded-soft bg-accent-primary border border-accent-primary text-[#12131a] text-[13px] font-label hover:opacity-90 transition-all duration-150 disabled:opacity-60 disabled:cursor-not-allowed"
        onclick={() => void triggerMarketSync()}
        disabled={syncLoading}
      >
        {syncLoading ? 'Syncing...' : 'Sync Markets'}
      </button>
      <button class="px-3 py-2 rounded-soft bg-elevated border border-border-subtle text-[13px] font-label text-text-secondary hover:text-text-primary hover:border-border-active transition-all duration-150" onclick={() => void loadMarkets()}>Refresh</button>
    </div>
  </header>

  {#if syncMessage}
    <section class="border border-success rounded-soft bg-surface p-3">
      <p class="m-0 text-[13px] text-success">{syncMessage}</p>
    </section>
  {/if}
  {#if syncError}
    <section class="border border-danger rounded-soft bg-surface p-3">
      <p class="m-0 text-[13px] text-danger">Sync gagal: {syncError}</p>
    </section>
  {/if}

  {#if response}
    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <SummaryCard title="Tracked Markets" value={String(response.summary.total)} subtitle="Market aktif atau memiliki aktivitas" badgeLabel="markets" badgeVariant="info" />
      <SummaryCard title="Active Markets" value={String(response.summary.active)} subtitle="Masih aktif di source market" badgeLabel="active" badgeVariant="success" />
      <SummaryCard title="With Positions" value={String(response.summary.withPositions)} subtitle="Market dengan posisi terbuka" badgeLabel="positions" badgeVariant="warning" />
      <SummaryCard title="Trade Volume" value={formatCurrency(response.summary.totalVolume)} subtitle={`${response.summary.withTrades} market memiliki trade`} badgeLabel="volume" badgeVariant="info" />
    </section>
  {/if}

  <section class="border border-border-subtle rounded-soft bg-surface p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
    <label class="grid gap-1 text-text-secondary text-[13px] font-label">
      Category
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" bind:value={category} placeholder="contoh: politics" />
    </label>
    <label class="grid gap-1 text-text-secondary text-[13px] font-label">
      Market
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" bind:value={market} placeholder="condition_id atau slug" />
    </label>
    <label class="grid gap-1 text-text-secondary text-[13px] font-label">
      Limit
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" type="number" min="1" max="200" bind:value={limit} />
    </label>
    <div class="flex items-end gap-2">
      <label class="flex items-center gap-2 cursor-pointer text-text-primary text-[13px] font-label mt-6">
        <input class="accent-accent-primary" type="checkbox" bind:checked={activeOnly} />
        Active Only
      </label>
      <button class="flex-1 border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-label text-[13px] cursor-pointer hover:bg-highest transition-colors duration-150" onclick={() => void loadMarkets()}>Apply Filter</button>
    </div>
  </section>

  {#if loading}
    <section class="border border-border-subtle rounded-soft bg-surface p-4">
      <p class="text-text-secondary">Memuat data market...</p>
    </section>
  {:else if errorMessage}
    <section class="border border-danger rounded-soft bg-surface p-4">
      <p class="text-danger">Gagal memuat market: {errorMessage}</p>
    </section>
  {:else if response}
    <section class="border border-border-subtle rounded-soft bg-surface p-4 overflow-x-auto">
      <table class="w-full border-collapse min-w-[1100px]">
        <thead>
          <tr>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Market</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Status</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Category</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Tokens</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Active Pos</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Closed Pos</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Trades</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Volume</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Signals</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Avg Signal</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Wallets</th>
            <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pt-0">Last Sync</th>
          </tr>
        </thead>
        <tbody>
          {#if response.data.length === 0}
            <tr><td colspan="12" class="text-text-secondary text-[13px] py-4">Belum ada market untuk filter saat ini.</td></tr>
          {:else}
            {#each marketRows() as item}
              <tr class="border-b border-border-subtle last:border-b-0">
                <td class="py-2 pr-3">
                  <button
                    class="text-left"
                    onclick={() => void toggleMarketDetail(item.conditionId)}
                    title="Lihat detail market"
                  >
                    <strong class="text-text-primary text-[13px] font-body">{item.title || item.question || item.slug || item.conditionId}</strong>
                  </button>
                  <span class="block text-[11px] text-text-muted font-mono">{item.slug || item.conditionId}</span>
                </td>
                <td class="py-2 pr-3"><StatusBadge label={item.statusLabel} variant={item.statusVariant} /></td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.category || '-'}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.tokenCount}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.activePositions}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.closedPositions}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.tradeCount}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{formatCurrency(item.totalVolume)}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.signalCount}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{item.avgSignalStrength.toFixed(2)}</td>
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">
                  {walletCount(item)}
                  <span class="block text-[11px] text-text-muted">{topWalletNames(item)}</span>
                </td>
                <td class="py-2 text-text-muted text-[12px] font-mono">{formatDateTime(item.lastSyncedAt)}</td>
              </tr>
            {/each}
          {/if}
        </tbody>
      </table>
    </section>
  {/if}

  {#if selectedConditionId}
    <section class="border border-border-subtle rounded-soft bg-surface p-4">
      <header class="flex items-center justify-between mb-3">
        <h2 class="m-0 text-[16px] text-text-primary">Detail Market: {selectedConditionId}</h2>
        <button class="px-3 py-1 rounded-soft bg-elevated border border-border-subtle text-[12px] text-text-secondary" onclick={() => void toggleMarketDetail(selectedConditionId)}>Tutup</button>
      </header>

      {#if detailLoading}
        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <div class="h-20 rounded-soft bg-elevated border border-border-subtle animate-pulse"></div>
          <div class="h-20 rounded-soft bg-elevated border border-border-subtle animate-pulse"></div>
          <div class="h-20 rounded-soft bg-elevated border border-border-subtle animate-pulse"></div>
          <div class="h-20 rounded-soft bg-elevated border border-border-subtle animate-pulse"></div>
        </div>
        <div class="h-40 rounded-soft bg-elevated border border-border-subtle animate-pulse"></div>
      {:else if detailError}
        <p class="text-danger text-[13px]">Gagal memuat detail market: {detailError}</p>
      {:else if detailData && walletsData}
        <div class="flex items-center justify-between mb-3">
          <p class="m-0 text-[12px] text-text-secondary">
            Detail otomatis refresh tiap {Math.round(REFRESH_MS / 1000)} detik selama panel terbuka.
          </p>
          <a
            class="px-3 py-1 rounded-soft bg-elevated border border-border-subtle text-[12px] text-text-secondary hover:text-text-primary"
            href={marketDetailJsonUrl(selectedConditionId)}
            target="_blank"
            rel="noreferrer"
          >
            Buka JSON
          </a>
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3 mb-4">
          <SummaryCard title="Total Trade" value={String(detailData.market.tradeCount)} subtitle="Trade terdeteksi di market ini" badgeLabel="trades" badgeVariant="info" />
          <SummaryCard title="Wallet Aktif" value={String(detailData.market.activeWalletCount)} subtitle="Wallet trader pada market" badgeLabel="wallets" badgeVariant="success" />
          <SummaryCard title="Signal Count" value={String(detailData.signals.signalCount)} subtitle={`Buy ${detailData.signals.buySignals} / Sell ${detailData.signals.sellSignals}`} badgeLabel="signals" badgeVariant="warning" />
          <SummaryCard title="Order Count" value={String(detailData.orders.orderCount)} subtitle={`Open ${detailData.orders.openOrders} / Filled ${detailData.orders.filledOrders}`} badgeLabel="orders" badgeVariant="info" />
        </div>

        <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-4">
          <div class="border border-border-subtle rounded-soft p-3 bg-elevated">
            <h3 class="m-0 mb-2 text-[13px] text-text-primary">Ringkasan Execution Log</h3>
            <p class="m-0 text-[12px] text-text-secondary">Total Log: {detailData.executionLogs.logCount}</p>
            <p class="m-0 text-[12px] text-text-secondary">Success: {detailData.executionLogs.successLogs}</p>
            <p class="m-0 text-[12px] text-text-secondary">Error: {detailData.executionLogs.errorLogs}</p>
            <p class="m-0 text-[12px] text-text-secondary">Last Log: {formatDateTime(detailData.executionLogs.lastLogAt)}</p>
          </div>
          <div class="border border-border-subtle rounded-soft p-3 bg-elevated">
            <h3 class="m-0 mb-2 text-[13px] text-text-primary">Ringkasan Wallet Trader</h3>
            <p class="m-0 text-[12px] text-text-secondary">Total Wallet: {walletsData.summary.totalWallets}</p>
            <p class="m-0 text-[12px] text-text-secondary">Total Trades: {walletsData.summary.totalTrades}</p>
            <p class="m-0 text-[12px] text-text-secondary">Total Buys: {walletsData.summary.totalBuys}</p>
            <p class="m-0 text-[12px] text-text-secondary">Total Sells: {walletsData.summary.totalSells}</p>
          </div>
        </div>

        <div class="overflow-x-auto">
          <table class="w-full border-collapse min-w-[800px]">
            <thead>
              <tr>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2 pr-3">Wallet</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2 pr-3">Address</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2 pr-3">Trades</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2 pr-3">Buy</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2 pr-3">Sell</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2 pr-3">Volume</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-2">Last Trade</th>
              </tr>
            </thead>
            <tbody>
              {#if walletsData.data.length === 0}
                <tr><td colspan="7" class="text-text-secondary text-[13px] py-3">Belum ada wallet trader untuk market ini.</td></tr>
              {:else}
                {#each walletsData.data as wallet}
                  <tr class="border-b border-border-subtle last:border-b-0">
                    <td class="py-2 pr-3 text-text-primary text-[13px]">{wallet.walletName}</td>
                    <td class="py-2 pr-3 text-text-muted text-[12px] font-mono">{wallet.walletAddress || '-'}</td>
                    <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{wallet.tradeCount}</td>
                    <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{wallet.buyCount}</td>
                    <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{wallet.sellCount}</td>
                    <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{formatCurrency(wallet.totalVolume)}</td>
                    <td class="py-2 text-text-muted text-[12px] font-mono">{formatDateTime(wallet.lastTradedAt)}</td>
                  </tr>
                {/each}
              {/if}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  {/if}
</main>
