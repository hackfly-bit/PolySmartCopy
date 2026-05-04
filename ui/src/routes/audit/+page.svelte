<script lang="ts">
  import { fetchJson } from '$lib/api';
  import { onMount } from 'svelte';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  interface SnapshotItem {
    id: number;
    marketId: string | null;
    status: string;
    note: string | null;
    occurredAt: string | null;
    context: Record<string, unknown> | null;
  }

  interface SnapshotListResponse {
    data: SnapshotItem[];
  }

  let marketId = $state('');
  let snapshots = $state<SnapshotItem[]>([]);
  let loading = $state(true);
  let errorMessage = $state('');
  let createMessage = $state('');

  async function loadSnapshots(): Promise<void> {
    try {
      const query = marketId ? `?marketId=${encodeURIComponent(marketId)}&limit=20` : '?limit=20';
      const response = await fetchJson<SnapshotListResponse>(`/internal/shadow-audit/snapshots${query}`);
      snapshots = response.data;
      errorMessage = '';
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  async function captureSnapshot(): Promise<void> {
    createMessage = '';
    try {
      await fetchJson('/internal/shadow-audit/snapshot', {
        method: 'POST',
        body: JSON.stringify({ marketId: marketId || undefined, minutes: 60, recentLimit: 20, label: 'ui-manual', note: 'Captured from Svelte dashboard' }),
        headers: { 'x-actor': 'ui-operator' },
      });
      createMessage = 'Snapshot berhasil disimpan';
      await loadSnapshots();
    } catch (error) {
      createMessage = `Gagal menyimpan snapshot: ${error instanceof Error ? error.message : String(error)}`;
    }
  }

  onMount(() => { void loadSnapshots(); });
</script>

<main class="grid gap-6">
  <header class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle">
    <div class="flex items-center gap-4">
      <div class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" class="text-[#12131a]">
          <path d="M9 5H7v14h12V7h-6v10H9V5z" stroke="currentColor" stroke-width="2" fill="currentColor" opacity="0.2"/>
          <path d="M9 5H7v14h12V7h-6v10H9V5z" stroke="currentColor" stroke-width="2"/>
          <path d="M9 5h6v6H9z" stroke="currentColor" stroke-width="2"/>
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Shadow Audit</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Snapshot parity dan histori audit cutover</p>
      </div>
    </div>
  </header>

  <section class="border border-border-subtle rounded-soft bg-surface p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
    <label class="grid gap-2 text-text-secondary text-[13px] font-label">
      Market ID
      <input class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary" bind:value={marketId} placeholder="condition_id (opsional)" />
    </label>
    <div class="flex items-end gap-2 lg:col-span-2">
      <button class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 font-label text-[13px] cursor-pointer hover:bg-highest transition-colors duration-150" onclick={() => void loadSnapshots()}>Refresh Snapshot</button>
      <button class="border border-accent-primary rounded-soft bg-accent-primary text-accent-text px-3 py-2 font-label text-[13px] font-semibold cursor-pointer hover:bg-accent-hover transition-colors duration-150" onclick={() => void captureSnapshot()}>Capture Snapshot</button>
    </div>
    {#if createMessage}
      <p class="m-0 text-text-muted text-[13px] lg:col-span-4 self-center">{createMessage}</p>
    {/if}
  </section>

  {#if loading}
    <section class="border border-border-subtle rounded-soft bg-surface p-4"><p class="text-text-secondary">Memuat snapshot...</p></section>
  {:else if errorMessage}
    <section class="border border-danger rounded-soft bg-surface p-4"><p class="text-danger">Gagal memuat snapshot: {errorMessage}</p></section>
  {:else}
    <section class="border border-border-subtle rounded-soft bg-surface p-5">
      <div class="flex justify-between items-center mb-5">
        <div>
          <h2 class="m-0 text-[16px] text-text-primary">Histori Snapshot</h2>
          <p class="mt-1 mb-0 text-[13px] text-text-secondary">Audit trail dan snapshot sistem</p>
        </div>
        <StatusBadge label={`${snapshots.length} snapshots`} variant="info" />
      </div>
      {#if snapshots.length === 0}
        <p class="text-text-secondary">Belum ada snapshot untuk filter saat ini.</p>
      {:else}
        <ul class="list-none m-0 p-0 grid gap-2">
          {#each snapshots as item}
            <li class="border border-border-subtle rounded-soft bg-elevated p-3">
              <div class="flex justify-between gap-3 text-[13px]">
                <strong class="text-text-primary font-mono">#{item.id}</strong>
                <span class="text-text-muted font-mono">{item.marketId || 'all-markets'}</span>
                <span class="text-text-secondary">{item.status}</span>
                <span class="text-text-muted font-mono">{item.occurredAt || '-'}</span>
              </div>
              <p class="mt-2 mb-0 text-[13px] text-text-secondary">{item.note || '-'}</p>
            </li>
          {/each}
        </ul>
      {/if}
    </section>
  {/if}
</main>