<script lang="ts">
  import { onDestroy, onMount } from 'svelte';
  import { fetchJson } from '$lib/api';
  import SummaryCard from '$lib/components/cards/SummaryCard.svelte';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  type BadgeVariant = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

  interface InternalStatusResponse {
    timestamp: number;
    runtime: {
      executionMode: string;
      dryRun: boolean;
      isReadOnly: boolean;
      source: string;
      loadedAt: number;
      rollout: {
        tradeProcessingEnabled: boolean;
        fusionProcessingEnabled: boolean;
        executionProcessingEnabled: boolean;
        orderSyncEnabled: boolean;
      };
    };
    redis: {
      healthy: boolean;
      ping: string | null;
      status: string;
    };
    queues: Record<string, number>;
    metrics: {
      worker: {
        processedTrades: number;
        processedFusion: number;
        processedExecution: number;
        syncRuns: number;
        syncErrors: number;
        skippedExecution: number;
      };
    };
  }

  let data = $state<InternalStatusResponse | null>(null);
  let errorMessage = $state('');
  let loading = $state(true);
  let lastRefreshedAt = $state('');
  let timer: ReturnType<typeof setInterval> | null = null;
  const REFRESH_MS = 5000;

  async function loadStatus(): Promise<void> {
    try {
      data = await fetchJson<InternalStatusResponse>('/internal/status');
      errorMessage = '';
      lastRefreshedAt = new Date().toLocaleTimeString();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  function modeVariant(mode: string): BadgeVariant {
    if (mode === 'live') return 'danger';
    if (mode === 'dry-run') return 'warning';
    return 'info';
  }

  function healthVariant(isHealthy: boolean): BadgeVariant {
    return isHealthy ? 'success' : 'danger';
  }

  function queueVariant(value: number): BadgeVariant {
    if (value < 0) return 'danger';
    if (value > 0) return 'warning';
    return 'success';
  }

  function rolloutVariant(enabled: boolean): BadgeVariant {
    return enabled ? 'success' : 'neutral';
  }

  function totalQueueDepth(): number {
    if (!data) return 0;
    return Object.values(data.queues).reduce((sum, value) => sum + Math.max(value, 0), 0);
  }

  function workerVolume(): number {
    if (!data) return 0;
    const worker = data.metrics.worker;
    return worker.processedTrades + worker.processedFusion + worker.processedExecution + worker.syncRuns;
  }

  function runtimeState(): { label: string; variant: BadgeVariant; subtitle: string } {
    if (!data) return { label: '-', variant: 'neutral', subtitle: '-' };
    if (data.runtime.isReadOnly) return { label: 'Guarded', variant: 'info', subtitle: 'Mode read-only aktif' };
    if (data.runtime.dryRun) return { label: 'Simulation', variant: 'warning', subtitle: 'Eksekusi masih simulasi' };
    return { label: 'Live Ready', variant: 'danger', subtitle: 'Eksekusi dapat submit order' };
  }

  function queueEntries(): Array<{ key: string; label: string; value: number }> {
    if (!data) return [];
    return Object.entries(data.queues)
      .map(([key, value]) => ({
        key,
        value,
        label: key.replace('queue:', '').replaceAll(':', ' / '),
      }))
      .sort((left, right) => right.value - left.value);
  }

  function rolloutEntries(): Array<{ label: string; enabled: boolean }> {
    if (!data) return [];
    return [
      { label: 'Trade Processing', enabled: data.runtime.rollout.tradeProcessingEnabled },
      { label: 'Fusion Processing', enabled: data.runtime.rollout.fusionProcessingEnabled },
      { label: 'Execution Processing', enabled: data.runtime.rollout.executionProcessingEnabled },
      { label: 'Order Sync', enabled: data.runtime.rollout.orderSyncEnabled },
    ];
  }

  function workerMetricCards(): Array<{ label: string; value: number; helper: string }> {
    if (!data) return [];
    const worker = data.metrics.worker;
    return [
      { label: 'Processed Trades', value: worker.processedTrades, helper: 'Trade webhook yang diproses' },
      { label: 'Fusion Runs', value: worker.processedFusion, helper: 'Agregasi signal yang berjalan' },
      { label: 'Executed Orders', value: worker.processedExecution, helper: 'Eksekusi order yang tercatat' },
      { label: 'Sync Runs', value: worker.syncRuns, helper: 'Sinkronisasi order status' },
      { label: 'Sync Errors', value: worker.syncErrors, helper: 'Error pada proses sync' },
      { label: 'Skipped Execution', value: worker.skippedExecution, helper: 'Eksekusi yang dilewati oleh mode aman' },
    ];
  }

  function formatTimestamp(value: number | null | undefined): string {
    if (!value) return '-';
    return new Date(value).toLocaleString();
  }

  onMount(() => {
    void loadStatus();
    timer = setInterval(() => { void loadStatus(); }, REFRESH_MS);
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
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="currentColor" stroke-width="2" fill="currentColor" opacity="0.2"/>
          <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" stroke="currentColor" stroke-width="2"/>
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">System Status</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Status runtime, queue, worker, dan kesiapan infrastruktur</p>
      </div>
    </div>
    <div class="flex items-center gap-3">
      <div class="text-right">
        <p class="m-0 text-[12px] text-text-muted font-label">Last updated</p>
        <p class="mt-0.5 mb-0 text-[14px] text-text-primary font-mono">{lastRefreshedAt || '-'}</p>
      </div>
      <button class="px-3 py-2 rounded-soft bg-elevated border border-border-subtle text-[13px] font-label text-text-secondary hover:text-text-primary hover:border-border-active transition-all duration-150" onclick={() => void loadStatus()}>Refresh</button>
    </div>
  </header>

  {#if loading}
    <section class="border border-border-subtle rounded-soft bg-surface p-4"><p class="text-text-secondary">Memuat status sistem...</p></section>
  {:else if errorMessage}
    <section class="border border-danger rounded-soft bg-surface p-4">
      <p class="text-danger">Gagal memuat data: {errorMessage}</p>
      <button class="mt-2 border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-label text-[13px] cursor-pointer hover:bg-highest transition-colors duration-150" onclick={() => void loadStatus()}>Coba Lagi</button>
    </section>
  {:else if data}
    <section class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      <SummaryCard title="Runtime State" value={runtimeState().label} subtitle={runtimeState().subtitle} badgeLabel={data.runtime.executionMode} badgeVariant={modeVariant(data.runtime.executionMode)} />
      <SummaryCard title="Redis Health" value={data.redis.healthy ? 'Connected' : 'Unavailable'} subtitle={`${data.redis.status}${data.redis.ping ? ` · ${data.redis.ping}` : ''}`} badgeLabel={data.redis.healthy ? 'healthy' : 'down'} badgeVariant={healthVariant(data.redis.healthy)} />
      <SummaryCard title="Queue Depth" value={String(totalQueueDepth())} subtitle={`${queueEntries().length} queue terpantau`} badgeLabel={totalQueueDepth() > 0 ? 'pending' : 'stable'} badgeVariant={totalQueueDepth() > 0 ? 'warning' : 'success'} />
      <SummaryCard title="Worker Throughput" value={String(workerVolume())} subtitle={`Loaded ${formatTimestamp(data.runtime.loadedAt)}`} badgeLabel={data.runtime.source} badgeVariant="info" />
    </section>

    <section class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <article class="border border-border-subtle rounded-soft bg-surface p-4">
        <div class="flex justify-between items-start gap-4 mb-4">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Readiness Snapshot</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Status komponen utama untuk mode operasi saat ini</p>
          </div>
          <StatusBadge label={runtimeState().label} variant={runtimeState().variant} />
        </div>
        <div class="grid gap-2">
          {#each [
            { label: 'Execution Mode', value: data.runtime.executionMode, variant: modeVariant(data.runtime.executionMode) },
            { label: 'Read Only', value: data.runtime.isReadOnly ? 'on' : 'off', variant: data.runtime.isReadOnly ? 'info' as const : 'success' as const },
            { label: 'Dry Run', value: data.runtime.dryRun ? 'on' : 'off', variant: data.runtime.dryRun ? 'warning' as const : 'neutral' as const },
            { label: 'Redis', value: data.redis.healthy ? 'up' : 'down', variant: healthVariant(data.redis.healthy) },
            { label: 'Config Source', value: data.runtime.source, variant: 'neutral' as const },
            { label: 'Loaded At', value: formatTimestamp(data.runtime.loadedAt), variant: 'neutral' as const },
          ] as row}
            <div class="flex justify-between items-center gap-4 border-b border-border-subtle pb-2 last:border-b-0 last:pb-0">
              <span class="text-text-secondary text-[13px]">{row.label}</span>
              {#if row.variant === 'neutral'}
                <strong class="text-text-primary text-[13px] font-mono">{row.value}</strong>
              {:else}
                <StatusBadge label={row.value} variant={row.variant} />
              {/if}
            </div>
          {/each}
        </div>
      </article>

      <article class="border border-border-subtle rounded-soft bg-surface p-4">
        <div class="flex justify-between items-start gap-4 mb-4">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Rollout Flags</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Kontrol pipeline yang aktif di runtime saat ini</p>
          </div>
          <StatusBadge label={`${rolloutEntries().filter((item) => item.enabled).length} enabled`} variant="info" />
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {#each rolloutEntries() as item}
            <div class="border border-border-subtle rounded-soft bg-elevated p-3">
              <div class="flex justify-between items-center gap-3">
                <strong class="text-text-primary text-[13px]">{item.label}</strong>
                <StatusBadge label={item.enabled ? 'on' : 'off'} variant={rolloutVariant(item.enabled)} />
              </div>
              <p class="mt-2 mb-0 text-[12px] text-text-secondary">{item.enabled ? 'Flag aktif dan ikut diproses worker.' : 'Flag nonaktif sehingga jalur ini ditahan.'}</p>
            </div>
          {/each}
        </div>
      </article>
    </section>

    <section class="grid grid-cols-1 lg:grid-cols-2 gap-4">
      <article class="border border-border-subtle rounded-soft bg-surface p-4">
        <div class="flex justify-between items-start gap-4 mb-4">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Queue Monitor</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Panjang antrean worker dan DLQ saat ini</p>
          </div>
          <StatusBadge label={`${totalQueueDepth()} items`} variant={totalQueueDepth() > 0 ? 'warning' : 'success'} />
        </div>
        <div class="overflow-x-auto">
          <table class="w-full border-collapse min-w-[420px]">
            <thead>
              <tr>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Queue</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Status</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pt-0">Items</th>
              </tr>
            </thead>
            <tbody>
              {#each queueEntries() as item}
                <tr class="border-b border-border-subtle last:border-b-0">
                  <td class="py-2 pr-3 text-text-primary text-[13px] font-mono">{item.label}</td>
                  <td class="py-2 pr-3"><StatusBadge label={item.value < 0 ? 'error' : item.value > 0 ? 'active' : 'idle'} variant={queueVariant(item.value)} /></td>
                  <td class="py-2 text-text-secondary text-[13px] font-mono">{item.value}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </article>

      <article class="border border-border-subtle rounded-soft bg-surface p-4">
        <div class="flex justify-between items-start gap-4 mb-4">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Worker Metrics</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Counter proses utama dari worker pipeline</p>
          </div>
          <StatusBadge label="live counters" variant="info" />
        </div>
        <div class="grid gap-3">
          {#each workerMetricCards() as item}
            <div class="border border-border-subtle rounded-soft bg-elevated p-3">
              <div class="flex justify-between items-center gap-3">
                <strong class="text-text-primary text-[13px]">{item.label}</strong>
                <span class="text-[18px] font-mono font-medium text-text-primary">{item.value}</span>
              </div>
              <p class="mt-2 mb-0 text-[12px] text-text-secondary">{item.helper}</p>
            </div>
          {/each}
        </div>
      </article>
    </section>
  {/if}
</main>