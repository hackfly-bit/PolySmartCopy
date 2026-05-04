<script lang="ts">
  import { fetchJson } from '$lib/api';
  import { onMount } from 'svelte';

  interface QueueStat {
    name: string;
    size: number;
  }

  interface QueueItem {
    index: number;
    raw: string;
    data?: any;
  }

  let stats = $state<QueueStat[]>([]);
  let selectedQueue = $state<string | null>(null);
  let queueItems = $state<QueueItem[]>([]);
  let loading = $state(true);
  let loadingItems = $state(false);
  let actionMessage = $state('');
  let actionError = $state('');

  async function loadStats(): Promise<void> {
    try {
      loading = true;
      const res = await fetchJson<{ data: QueueStat[] }>('/internal/queues');
      stats = res.data;
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  async function selectQueue(name: string): Promise<void> {
    selectedQueue = name;
    actionMessage = '';
    actionError = '';
    await loadQueueItems(name);
  }

  async function loadQueueItems(name: string): Promise<void> {
    try {
      loadingItems = true;
      const res = await fetchJson<{ data: QueueItem[] }>(`/internal/queues/${name}`);
      queueItems = res.data;
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    } finally {
      loadingItems = false;
    }
  }

  async function purgeQueue(name: string): Promise<void> {
    if (!confirm(`Are you sure you want to PURGE all items in ${name}? This action cannot be undone.`)) {
      return;
    }
    
    try {
      await fetchJson(`/internal/queues/${name}`, { method: 'DELETE' });
      actionMessage = `Queue ${name} purged successfully.`;
      queueItems = [];
      await loadStats();
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    }
  }

  async function processAction(action: 'delete' | 'requeue', name: string, item: QueueItem): Promise<void> {
    const actionLabel = action === 'delete' ? 'delete this item' : 'requeue this item back to main queue';
    if (!confirm(`Are you sure you want to ${actionLabel}?`)) {
      return;
    }

    try {
      await fetchJson(`/internal/queues/${name}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, rawItem: item.raw }),
      });
      actionMessage = `Item ${action}d successfully.`;
      await loadQueueItems(name);
      await loadStats();
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    }
  }

  onMount(() => {
    void loadStats();
  });
</script>

<main class="grid gap-6">
  <header class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle">
    <div class="flex items-center gap-4">
      <div class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" class="text-[#12131a]">
          <path d="M4 6h16M4 12h16m-7 6h7" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Queue Management</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Monitor sizes and intervene in active operations</p>
      </div>
    </div>
    <div class="flex items-center gap-3">
      <button onclick={() => void loadStats()} class="border border-border-subtle rounded-soft px-4 py-2 bg-elevated text-text-primary font-label text-[13px] hover:bg-highest transition-colors cursor-pointer">
        Refresh Status
      </button>
    </div>
  </header>

  {#if actionMessage}
    <div class="border border-success rounded-soft bg-surface p-4">
      <p class="m-0 text-success text-[13px]">{actionMessage}</p>
    </div>
  {/if}

  {#if actionError}
    <div class="border border-danger rounded-soft bg-surface p-4">
      <p class="m-0 text-danger text-[13px]">Error: {actionError}</p>
    </div>
  {/if}

  <div class="grid grid-cols-1 lg:grid-cols-4 gap-6 items-start">
    <div class="lg:col-span-1 grid gap-2">
      <h2 class="text-[14px] uppercase tracking-[0.05em] text-text-muted font-label mb-2">Available Queues</h2>
      {#if loading}
        <div class="p-4 bg-surface rounded-soft border border-border-subtle text-text-secondary text-[13px]">Loading queues...</div>
      {:else}
        {#each stats as stat}
          <button 
            onclick={() => void selectQueue(stat.name)}
            class="flex items-center justify-between p-4 cursor-pointer rounded-soft border transition-all text-left {selectedQueue === stat.name ? 'border-accent-primary bg-highest' : 'border-border-subtle bg-surface hover:border-border-active'}"
          >
            <span class="font-mono text-[13px] text-text-primary">{stat.name}</span>
            <span class="bg-elevated px-2 py-0.5 rounded text-[12px] font-bold {stat.size > 0 ? 'text-accent-primary' : 'text-text-muted'}">
              {stat.size}
            </span>
          </button>
        {/each}
      {/if}
    </div>

    <div class="lg:col-span-3">
      {#if selectedQueue}
        <div class="bg-surface border border-border-subtle rounded-soft overflow-hidden">
          <div class="p-4 border-b border-border-subtle flex items-center justify-between bg-elevated">
            <h2 class="m-0 text-[16px] text-text-primary font-mono">{selectedQueue} Content</h2>
            <button 
              onclick={() => void purgeQueue(selectedQueue!)} 
              class="border border-danger/50 text-danger hover:bg-danger/10 transition-colors px-3 py-1.5 rounded text-[12px] font-bold uppercase tracking-[0.05em] cursor-pointer"
            >
              Purge Queue
            </button>
          </div>
          
          <div class="p-0 overflow-x-auto">
            {#if loadingItems}
              <div class="p-6 text-center text-text-muted text-[13px]">Loading items...</div>
            {:else if queueItems.length === 0}
              <div class="p-6 text-center text-text-muted text-[13px]">Queue is empty.</div>
            {:else}
              <table class="w-full text-left border-collapse min-w-[800px]">
                <thead>
                  <tr class="bg-highest/50">
                    <th class="p-3 text-[11px] font-label font-semibold text-text-muted uppercase tracking-[0.05em]">Idx</th>
                    <th class="p-3 text-[11px] font-label font-semibold text-text-muted uppercase tracking-[0.05em]">Paylaod / Summary</th>
                    <th class="p-3 text-[11px] font-label font-semibold text-text-muted uppercase tracking-[0.05em]">Market</th>
                    <th class="p-3 text-[11px] font-label font-semibold text-text-muted uppercase tracking-[0.05em] text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {#each queueItems as item}
                    <tr class="border-t border-border-subtle last:border-b-0 hover:bg-highest/50 transition-colors">
                      <td class="p-3 text-[13px] text-text-muted">{item.index}</td>
                      <td class="p-3 text-[13px]">
                        {#if item.data}
                          <div class="flex gap-2 mb-1">
                            {#if item.data.side}
                              <span class="px-1.5 py-0.5 rounded text-[10px] font-bold uppercase bg-elevated {item.data.side === 'BUY' ? 'text-[#00c853]' : 'text-danger'}">
                                {item.data.side}
                              </span>
                            {/if}
                            {#if item.data.source}
                               <span class="px-1.5 py-0.5 rounded text-[10px] uppercase bg-elevated text-text-secondary">{item.data.source}</span>
                            {/if}
                            <span class="text-text-primary">{item.data.id || 'No ID'}</span>
                          </div>
                          <details class="text-[11px] font-mono text-text-muted cursor-pointer mt-1">
                            <summary class="hover:text-text-primary">View Raw JSON</summary>
                            <div class="mt-2 p-2 bg-elevated rounded border border-border-subtle max-w-[400px] overflow-hidden truncate">
                              {item.raw}
                            </div>
                          </details>
                        {:else}
                          <div class="font-mono text-danger text-[11px] truncate max-w-[400px]">{item.raw}</div>
                        {/if}
                      </td>
                      <td class="p-3 text-[12px] font-mono text-text-secondary">
                        {item.data?.market || item.data?.conditionId || 'N/A'}
                      </td>
                      <td class="p-3 text-right">
                        <div class="flex justify-end gap-2">
                          {#if selectedQueue.startsWith('dlq:')}
                            <button 
                              onclick={() => void processAction('requeue', selectedQueue!, item)} 
                              class="text-[11px] border border-accent-primary/50 text-accent-primary hover:bg-accent-primary/10 px-2 py-1 rounded cursor-pointer transition-colors"
                            >
                              Requeue
                            </button>
                          {/if}
                          <a 
                            href={`/manage-queue/${selectedQueue}/${item.index}`}
                            class="text-[11px] border border-border-subtle text-text-secondary hover:bg-highest px-2 py-1 rounded cursor-pointer transition-colors no-underline"
                          >
                            Details
                          </a>
                          <button 
                            onclick={() => void processAction('delete', selectedQueue!, item)} 
                            class="text-[11px] border border-danger/50 text-danger hover:bg-danger/10 px-2 py-1 rounded cursor-pointer transition-colors"
                          >
                            Delete
                          </button>
                        </div>
                      </td>
                    </tr>
                  {/each}
                </tbody>
              </table>
              {#if queueItems.length === 100}
                 <div class="p-3 bg-highest text-center text-text-muted text-[11px]">Showing first 100 items only.</div>
              {/if}
            {/if}
          </div>
        </div>
      {:else}
        <div class="h-[200px] flex items-center justify-center border border-dashed border-border-subtle rounded-soft text-text-muted text-[13px]">
          Select a queue to view its contents
        </div>
      {/if}
    </div>
  </div>
</main>
