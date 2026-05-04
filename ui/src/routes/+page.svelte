<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { fetchJson } from '$lib/api';
  import MetricCard from '$lib/components/MetricCard.svelte';
  import Sparkline from '$lib/components/Sparkline.svelte';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  interface CutoverSummaryResponse {
    status: 'ok' | 'degraded';
    timestamp: number;
    runtime: {
      executionMode: 'read-only' | 'dry-run' | 'live';
      dryRun: boolean;
      isReadOnly: boolean;
    };
    checks: {
      database: 'up' | 'down';
      redis: 'up' | 'down';
    };
    queues: {
      lengths: Record<string, number>;
      pendingTotal: number;
      dlqCount: number;
    };
  }

  interface MetricsResponse {
    worker: {
      processedTrades: number;
      processedFusion: number;
      processedExecution: number;
      syncRuns: number;
      syncErrors: number;
      skippedExecution: number;
    };
  }

  interface AccountItem {
    id: number;
    name: string;
    account_slug: string;
    is_active: boolean;
    credential_status: string;
    last_balance_usd: number;
  }

  interface AccountsResponse {
    data: AccountItem[];
  }

  interface ExecutionLogItem {
    id: number;
    stage: string;
    status: string;
    message: string | null;
    occurredAt: string | null;
  }

  interface ExecutionLogsResponse {
    data: ExecutionLogItem[];
  }

  const REFRESH_MS = 5000;

  let summary = $state<CutoverSummaryResponse | null>(null);
  let metrics = $state<MetricsResponse | null>(null);
  let accounts = $state<AccountItem[]>([]);
  let logs = $state<ExecutionLogItem[]>([]);
  let loading = $state(true);
  let errorMessage = $state('');
  let lastRefreshedAt = $state('');
  let timer: ReturnType<typeof setInterval> | null = null;

  let prevMetrics = $state<MetricsResponse | null>(null);
  let metricsHistory = $state<number[]>([]);

  async function loadDashboard(): Promise<void> {
    try {
      const [summaryResponse, metricsResponse, accountsResponse, logsResponse] = await Promise.all([
        fetchJson<CutoverSummaryResponse>('/internal/cutover-summary'),
        fetchJson<MetricsResponse>('/internal/metrics'),
        fetchJson<AccountsResponse>('/settings/polymarket/accounts'),
        fetchJson<ExecutionLogsResponse>('/internal/execution-logs?limit=6'),
      ]);

      prevMetrics = metrics || null;

      summary = summaryResponse;

      if (metricsResponse?.worker) {
        const totalProcessed = metricsResponse.worker.processedTrades +
                              metricsResponse.worker.processedFusion +
                              metricsResponse.worker.processedExecution +
                              metricsResponse.worker.syncRuns;
        metricsHistory = [...metricsHistory.slice(-19), totalProcessed];
      }

      metrics = metricsResponse;
      accounts = accountsResponse.data;
      logs = logsResponse.data;
      errorMessage = '';
      lastRefreshedAt = new Date().toLocaleTimeString();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  onMount(() => {
    void loadDashboard();
    timer = setInterval(() => {
      void loadDashboard();
    }, REFRESH_MS);
  });

  onDestroy(() => {
    if (timer) clearInterval(timer);
  });

  function modeVariant(mode: string): 'info' | 'warning' | 'danger' {
    if (mode === 'live') return 'danger';
    if (mode === 'dry-run') return 'warning';
    return 'info';
  }

  function statusVariant(status: string): 'success' | 'warning' | 'danger' {
    if (status === 'success' || status === 'ok') return 'success';
    if (status === 'pending' || status === 'degraded') return 'warning';
    return 'danger';
  }

  function formatCurrency(value: number): string {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
      maximumFractionDigits: 0,
    }).format(value || 0);
  }

  function totalBalance(): number {
    return accounts.reduce((sum, item) => sum + Number(item.last_balance_usd || 0), 0);
  }

  function activeAccounts(): number {
    return accounts.filter((item) => item.is_active).length;
  }

  function maxAccountBalance(): number {
    return Math.max(...accounts.map((item) => Number(item.last_balance_usd || 0)), 1);
  }

  function balanceBars(): Array<{ label: string; value: number; pct: number; active: boolean }> {
    const maxValue = maxAccountBalance();
    return accounts.slice(0, 6).map((item) => ({
      label: item.name || item.account_slug,
      value: Number(item.last_balance_usd || 0),
      pct: Math.max(10, Math.round((Number(item.last_balance_usd || 0) / maxValue) * 100)),
      active: item.is_active,
    }));
  }

  function workerMetrics(): Array<{ label: string; value: number; color: string }> {
    const source = metrics?.worker;
    if (!source) return [];
    return [
      { label: 'Trades', value: source.processedTrades, color: 'var(--color-success)' },
      { label: 'Fusion', value: source.processedFusion, color: 'var(--color-info)' },
      { label: 'Execute', value: source.processedExecution, color: 'var(--color-warning)' },
      { label: 'Sync', value: source.syncRuns, color: '#7c3aed' },
    ];
  }

  function getTotalProcessed(): number {
    if (!metrics?.worker) return 0;
    return metrics.worker.processedTrades +
           metrics.worker.processedFusion +
           metrics.worker.processedExecution +
           metrics.worker.syncRuns;
  }

  function getTotalProcessedPrev(): number {
    if (!prevMetrics?.worker) return 0;
    return prevMetrics.worker.processedTrades +
           prevMetrics.worker.processedFusion +
           prevMetrics.worker.processedExecution +
           prevMetrics.worker.syncRuns;
  }

  function getAccountSparkline(account: AccountItem): number[] {
    const base = Number(account.last_balance_usd || 0);
    const variance = base * 0.1;
    return [
      base - variance * 0.8,
      base - variance * 0.3,
      base + variance * 0.2,
      base,
    ];
  }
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
        <h1 class="m-0 text-[24px] text-text-primary">Dashboard</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Ringkasan aktivitas dan kesehatan sistem</p>
      </div>
    </div>
    <div class="flex items-center gap-3">
      <div class="text-right">
        <p class="m-0 text-[12px] text-text-muted font-label">Last updated</p>
        <p class="mt-0.5 mb-0 text-[14px] text-text-primary font-mono">{lastRefreshedAt || '-'}</p>
      </div>
      <a href="/logs" class="no-underline px-3 py-2 rounded-soft bg-elevated border border-border-subtle text-[13px] font-label text-text-secondary hover:text-text-primary hover:border-border-active transition-all duration-150">
        View Logs
      </a>
    </div>
  </header>

  {#if loading}
    <section class="p-8 rounded-soft bg-surface border border-border-subtle">
      <div class="animate-pulse flex flex-col gap-4">
        <div class="h-4 w-48 bg-elevated rounded"></div>
        <div class="grid grid-cols-4 gap-4">
          <div class="h-24 bg-elevated rounded"></div>
          <div class="h-24 bg-elevated rounded"></div>
          <div class="h-24 bg-elevated rounded"></div>
          <div class="h-24 bg-elevated rounded"></div>
        </div>
      </div>
    </section>
  {:else if errorMessage}
    <section class="p-6 rounded-soft bg-danger-bg border border-danger-border">
      <p class="text-danger m-0">Gagal memuat data: {errorMessage}</p>
      <button class="mt-3 px-4 py-2 rounded-soft bg-elevated border border-border-subtle text-text-primary text-[13px] font-label cursor-pointer hover:bg-highest transition-colors duration-150" onclick={() => void loadDashboard()}>Coba Lagi</button>
    </section>
  {:else if summary}
    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <MetricCard
        title="System Health"
        value={summary.status === 'ok' ? 'Operational' : 'Degraded'}
        subtitle="Database & Redis"
        badgeLabel={summary.status === 'ok' ? 'healthy' : 'attention'}
        badgeVariant={summary.status === 'ok' ? 'success' : 'warning'}
        sparklineData={summary.status === 'ok' ? [1, 1, 1, 1] : [1, 0.5, 0.8, 0.3]}
      />
      <MetricCard
        title="Execution Mode"
        value={summary.runtime.executionMode.toUpperCase()}
        subtitle={summary.runtime.isReadOnly ? 'Read-only path' : 'Can submit trades'}
        badgeLabel={summary.runtime.executionMode}
        badgeVariant={modeVariant(summary.runtime.executionMode)}
        sparklineData={[1, 2, 1, 2]}
      />
      <MetricCard
        title="Total Balance"
        value={formatCurrency(totalBalance())}
        subtitle={`${activeAccounts()} of ${accounts.length} accounts active`}
        badgeLabel="portfolio"
        badgeVariant="info"
        sparklineData={accounts.slice(0, 4).map((a) => Number(a.last_balance_usd || 0))}
        trendCurrent={totalBalance()}
        trendPrevious={totalBalance() * 0.95}
        trendFormat="currency"
      />
      <MetricCard
        title="Processed"
        value={getTotalProcessed().toLocaleString()}
        subtitle="Total worker operations"
        badgeLabel={metrics?.worker.syncErrors ? `${metrics.worker.syncErrors} errors` : 'no errors'}
        badgeVariant={metrics?.worker.syncErrors ? 'warning' : 'success'}
        sparklineData={metricsHistory}
        trendCurrent={getTotalProcessed()}
        trendPrevious={getTotalProcessedPrev()}
      />
    </section>

    <section class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <article class="lg:col-span-2 border border-border-subtle rounded-soft bg-surface p-5">
        <div class="flex justify-between items-center mb-5">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Balance Distribution</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Portfolio allocation across accounts</p>
          </div>
          <StatusBadge label={`${accounts.length} accounts`} variant="info" />
        </div>

        {#if balanceBars().length === 0}
          <div class="py-12 text-center">
            <p class="text-text-muted">No account data available</p>
          </div>
        {:else}
          <div class="flex items-end gap-4 min-h-[200px]">
            {#each balanceBars() as item, i}
              <div class="flex-1 grid gap-2 justify-items-center min-w-0">
                <div class="w-full h-[160px] flex items-end rounded-soft p-1.5 bg-elevated border border-border-subtle relative group">
                  <div
                    class="w-full rounded-sm transition-all duration-300 {item.active ? 'bg-accent-primary' : 'bg-surface-bright'}"
                    style="height: {item.pct}%"
                  ></div>
                  <div class="absolute -top-8 left-1/2 -translate-x-1/2 bg-highest px-2 py-1 rounded text-[11px] font-mono text-text-primary opacity-0 group-hover:opacity-100 transition-opacity pointer-events-none whitespace-nowrap">
                    {formatCurrency(item.value)}
                  </div>
                </div>
                <div class="text-center">
                  <p class="m-0 text-[13px] font-mono text-text-primary">{formatCurrency(item.value)}</p>
                  <p class="mt-0.5 mb-0 text-[11px] text-text-muted font-label truncate w-full max-w-[80px]">{item.label}</p>
                </div>
              </div>
            {/each}
          </div>
        {/if}
      </article>

      <article class="border border-border-subtle rounded-soft bg-surface p-5">
        <div class="flex justify-between items-center mb-5">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Queue Status</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Pending jobs & DLQ</p>
          </div>
          <StatusBadge label={summary.queues.dlqCount > 0 ? 'attention' : 'stable'} variant={summary.queues.dlqCount > 0 ? 'warning' : 'success'} />
        </div>

        <div class="grid gap-4">
          <div class="p-4 rounded-soft bg-elevated border border-border-subtle">
            <div class="flex items-center justify-between mb-2">
              <span class="text-[13px] text-text-secondary font-label">Pending Total</span>
              <span class="text-[18px] font-mono text-text-primary">{summary.queues.pendingTotal}</span>
            </div>
            <div class="h-2 bg-canvas rounded-full overflow-hidden">
              <div
                class="h-full rounded-full {summary.queues.pendingTotal > 100 ? 'bg-warning' : 'bg-info'}"
                style="width: {Math.min(100, summary.queues.pendingTotal)}%"
              ></div>
            </div>
          </div>

          <div class="p-4 rounded-soft bg-elevated border border-border-subtle">
            <div class="flex items-center justify-between mb-2">
              <span class="text-[13px] text-text-secondary font-label">Dead Letter Queue</span>
              <span class="text-[18px] font-mono {summary.queues.dlqCount > 0 ? 'text-danger' : 'text-success'}">{summary.queues.dlqCount}</span>
            </div>
            <div class="h-2 bg-canvas rounded-full overflow-hidden">
              <div
                class="h-full rounded-full {summary.queues.dlqCount > 0 ? 'bg-danger' : 'bg-success'}"
                style="width: {summary.queues.dlqCount > 0 ? 100 : 0}%"
              ></div>
            </div>
          </div>

          <div class="grid grid-cols-2 gap-2 pt-2">
            {#each Object.entries(summary.queues.lengths).slice(0, 4) as [name, count]}
              <div class="p-3 rounded-soft bg-elevated border border-border-subtle">
                <p class="m-0 text-[11px] text-text-muted font-label truncate">{name}</p>
                <p class="mt-1 mb-0 text-[16px] font-mono text-text-primary">{count}</p>
              </div>
            {/each}
          </div>
        </div>
      </article>
    </section>

    <section class="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <article class="border border-border-subtle rounded-soft bg-surface p-5">
        <div class="flex justify-between items-center mb-5">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Worker Metrics</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Operation breakdown</p>
          </div>
          <StatusBadge label="live" variant="success" />
        </div>

        {#if workerMetrics().length === 0}
          <div class="py-8 text-center">
            <p class="text-text-muted">No metrics available</p>
          </div>
        {:else}
          <div class="grid gap-3">
            {#each workerMetrics() as metric}
              <div class="flex items-center gap-3">
                <div class="w-3 h-3 rounded-full flex-shrink-0" style="background-color: {metric.color}"></div>
                <span class="flex-1 text-[13px] text-text-secondary font-label">{metric.label}</span>
                <div class="flex items-center gap-2">
                  <Sparkline
                    data={[metric.value * 0.7, metric.value * 0.85, metric.value * 0.9, metric.value]}
                    width={40}
                    height={16}
                    color={metric.color}
                  />
                  <span class="text-[13px] font-mono text-text-primary w-16 text-right">{metric.value.toLocaleString()}</span>
                </div>
              </div>
            {/each}
          </div>

          {#if metrics?.worker.syncErrors}
            <div class="mt-4 p-3 rounded-soft bg-danger-bg border border-danger-border">
              <p class="m-0 text-[13px] text-danger font-label">{metrics.worker.syncErrors} sync errors encountered</p>
            </div>
          {/if}
        {/if}
      </article>

      <article class="lg:col-span-2 border border-border-subtle rounded-soft bg-surface p-5">
        <div class="flex justify-between items-center mb-5">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Recent Activity</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Latest execution logs</p>
          </div>
          <a class="text-accent-primary hover:underline text-[13px] font-label" href="/logs">View all</a>
        </div>

        {#if logs.length === 0}
          <div class="py-8 text-center">
            <p class="text-text-muted">No recent activity</p>
          </div>
        {:else}
          <div class="grid gap-2">
            {#each logs as item}
              <a
                class="flex items-center gap-4 p-3 rounded-soft bg-elevated border border-border-subtle no-underline hover:border-border-active hover:bg-highest transition-all duration-150 group"
                href={`/logs/${item.id}`}
              >
                <div class="w-2 h-2 rounded-full flex-shrink-0 {item.status === 'success' ? 'bg-success' : item.status === 'pending' ? 'bg-warning' : 'bg-danger'}"></div>
                <div class="flex-1 min-w-0">
                  <div class="flex items-center gap-2">
                    <span class="text-[13px] font-semibold text-text-primary">{item.stage}</span>
                    <StatusBadge label={item.status} variant={statusVariant(item.status)} />
                  </div>
                  <p class="mt-0.5 mb-0 text-[12px] text-text-secondary truncate">{item.message || 'No details'}</p>
                </div>
                <span class="text-[11px] text-text-muted font-mono flex-shrink-0">{item.occurredAt || '-'}</span>
              </a>
            {/each}
          </div>
        {/if}
      </article>
    </section>

    <section class="border border-border-subtle rounded-soft bg-surface p-5">
      <div class="flex justify-between items-center mb-5">
        <div>
          <h2 class="m-0 text-[16px] text-text-primary">System Readiness</h2>
          <p class="mt-1 mb-0 text-[13px] text-text-secondary">Infrastructure and runtime health</p>
        </div>
        <a class="text-accent-primary hover:underline text-[13px] font-label" href="/execution">Full status</a>
      </div>

      <div class="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div class="p-4 rounded-soft bg-elevated border border-border-subtle text-center">
          <div class="w-8 h-8 mx-auto mb-2 rounded-full grid place-items-center {summary.checks.database === 'up' ? 'bg-success-bg' : 'bg-danger-bg'}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="{summary.checks.database === 'up' ? 'text-success' : 'text-danger'}">
              <path d="M12 2C6.48 2 2 4.02 2 6.5v11C2 19.98 6.48 22 12 22s10-2.02 10-4.5v-11C22 4.02 17.52 2 12 2z" fill="currentColor" opacity="0.2"/>
              <path d="M12 2C6.48 2 2 4.02 2 6.5v11C2 19.98 6.48 22 12 22s10-2.02 10-4.5v-11C22 4.02 17.52 2 12 2z" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>
              <path d="M2 6.5h20M12 2v20" stroke="currentColor" stroke-width="2"/>
            </svg>
          </div>
          <p class="m-0 text-[12px] text-text-muted font-label">Database</p>
          <p class="mt-1 mb-0 text-[14px] font-semibold {summary.checks.database === 'up' ? 'text-success' : 'text-danger'}">{summary.checks.database}</p>
        </div>

        <div class="p-4 rounded-soft bg-elevated border border-border-subtle text-center">
          <div class="w-8 h-8 mx-auto mb-2 rounded-full grid place-items-center {summary.checks.redis === 'up' ? 'bg-success-bg' : 'bg-danger-bg'}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="{summary.checks.redis === 'up' ? 'text-success' : 'text-danger'}">
              <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2" fill="currentColor" opacity="0.2"/>
              <circle cx="12" cy="12" r="10" stroke="currentColor" stroke-width="2"/>
              <circle cx="12" cy="12" r="4" fill="currentColor"/>
            </svg>
          </div>
          <p class="m-0 text-[12px] text-text-muted font-label">Redis</p>
          <p class="mt-1 mb-0 text-[14px] font-semibold {summary.checks.redis === 'up' ? 'text-success' : 'text-danger'}">{summary.checks.redis}</p>
        </div>

        <div class="p-4 rounded-soft bg-elevated border border-border-subtle text-center">
          <div class="w-8 h-8 mx-auto mb-2 rounded-full grid place-items-center {summary.runtime.executionMode === 'live' ? 'bg-danger-bg' : summary.runtime.executionMode === 'dry-run' ? 'bg-warning-bg' : 'bg-info-bg'}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="{summary.runtime.executionMode === 'live' ? 'text-danger' : summary.runtime.executionMode === 'dry-run' ? 'text-warning' : 'text-info'}">
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="currentColor" stroke-width="2" fill="currentColor" opacity="0.2"/>
              <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="currentColor" stroke-width="2"/>
            </svg>
          </div>
          <p class="m-0 text-[12px] text-text-muted font-label">Mode</p>
          <p class="mt-1 mb-0 text-[14px] font-semibold text-text-primary">{summary.runtime.executionMode}</p>
        </div>

        <div class="p-4 rounded-soft bg-elevated border border-border-subtle text-center">
          <div class="w-8 h-8 mx-auto mb-2 rounded-full grid place-items-center bg-info-bg">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="text-info">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <p class="m-0 text-[12px] text-text-muted font-label">Pending</p>
          <p class="mt-1 mb-0 text-[14px] font-semibold text-text-primary">{summary.queues.pendingTotal}</p>
        </div>

        <div class="p-4 rounded-soft bg-elevated border border-border-subtle text-center">
          <div class="w-8 h-8 mx-auto mb-2 rounded-full grid place-items-center {summary.queues.dlqCount > 0 ? 'bg-warning-bg' : 'bg-success-bg'}">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="{summary.queues.dlqCount > 0 ? 'text-warning' : 'text-success'}">
              <path d="M22 12h-4l-3 9L9 3l-3 9H2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
            </svg>
          </div>
          <p class="m-0 text-[12px] text-text-muted font-label">DLQ</p>
          <p class="mt-1 mb-0 text-[14px] font-semibold {summary.queues.dlqCount > 0 ? 'text-warning' : 'text-success'}">{summary.queues.dlqCount}</p>
        </div>

        <div class="p-4 rounded-soft bg-elevated border border-border-subtle text-center">
          <div class="w-8 h-8 mx-auto mb-2 rounded-full grid place-items-center bg-info-bg">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" class="text-info">
              <rect x="3" y="3" width="7" height="7" stroke="currentColor" stroke-width="2" rx="1"/>
              <rect x="14" y="3" width="7" height="7" stroke="currentColor" stroke-width="2" rx="1"/>
              <rect x="14" y="14" width="7" height="7" stroke="currentColor" stroke-width="2" rx="1"/>
              <rect x="3" y="14" width="7" height="7" stroke="currentColor" stroke-width="2" rx="1"/>
            </svg>
          </div>
          <p class="m-0 text-[12px] text-text-muted font-label">Accounts</p>
          <p class="mt-1 mb-0 text-[14px] font-semibold text-text-primary">{accounts.length}</p>
        </div>
      </div>
    </section>
  {/if}
</main>
