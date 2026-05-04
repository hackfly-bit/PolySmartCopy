<script lang="ts">
  import { fetchJson } from '$lib/api';
  import { page } from '$app/stores';
  import { onMount } from 'svelte';
  import { goto } from '$app/navigation';

  interface QueueItem {
    index: number;
    raw: string;
    data?: any;
  }

  let queueName = $derived($page.params.queue || '');
  let itemIndex = $derived(Number($page.params.index));

  let item = $state<QueueItem | null>(null);
  let loading = $state(true);
  let error = $state('');
  let actionMessage = $state('');
  let actionError = $state('');

  async function loadItem() {
    try {
      loading = true;
      error = '';
      const res = await fetchJson<{ data: QueueItem[] }>(`/internal/queues/${queueName}`);
      const foundItem = res.data.find(i => i.index === itemIndex);
      if (foundItem) {
        item = foundItem;
      } else {
        error = 'Item not found in queue.';
      }
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      loading = false;
    }
  }

  async function processAction(action: 'delete' | 'requeue') {
    if (!item) return;

    const actionLabel = action === 'delete' ? 'delete this item' : 'requeue this item back to main queue';
    if (!confirm(`Are you sure you want to ${actionLabel}?`)) {
      return;
    }

    try {
      actionError = '';
      await fetchJson(`/internal/queues/${queueName}/action`, {
        method: 'POST',
        body: JSON.stringify({ action, rawItem: item.raw }),
      });
      actionMessage = `Item ${action}d successfully.`;
      
      // Navigate back after a short delay
      setTimeout(() => {
        goto('/manage-queue');
      }, 1500);
    } catch (err) {
      actionError = err instanceof Error ? err.message : String(err);
    }
  }

  onMount(() => {
    void loadItem();
  });

  function formatRaw(raw: string) {
    try {
      return JSON.stringify(JSON.parse(raw), null, 2);
    } catch {
      return raw;
    }
  }
</script>

<main class="grid gap-6">
  <header class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle">
    <div class="flex items-center gap-4">
      <div class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg" class="text-[#12131a]">
          <path d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
        </svg>
      </div>
      <div>
        <div class="flex items-center gap-2">
          <a href="/manage-queue" class="text-text-muted hover:text-text-primary transition-colors text-[14px]">Queues</a>
          <span class="text-text-muted text-[14px]">/</span>
          <h1 class="m-0 text-[24px] text-text-primary">Item Details</h1>
        </div>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary font-mono">{queueName} [{itemIndex}]</p>
      </div>
    </div>
    <div class="flex items-center gap-3">
      <button onclick={() => void loadItem()} class="border border-border-subtle rounded-soft px-4 py-2 bg-elevated text-text-primary font-label text-[13px] hover:bg-highest transition-colors cursor-pointer">
        Refresh
      </button>
      <a href="/manage-queue" class="border border-border-subtle rounded-soft px-4 py-2 bg-elevated text-text-primary font-label text-[13px] hover:bg-highest transition-colors cursor-pointer no-underline">
        Back
      </a>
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

  {#if loading}
    <div class="p-8 text-center text-text-muted text-[13px] border border-border-subtle rounded-soft bg-surface">
      Loading item...
    </div>
  {:else if error}
    <div class="p-8 text-center text-danger text-[13px] border border-danger/20 rounded-soft bg-surface">
      {error}
    </div>
  {:else if item}
    <div class="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
      <div class="lg:col-span-2 grid gap-6">
        <section class="bg-surface border border-border-subtle rounded-soft overflow-hidden">
          <div class="p-4 border-b border-border-subtle bg-elevated flex items-center justify-between">
            <h2 class="m-0 text-[14px] text-text-primary font-mono uppercase tracking-[0.05em]">Raw Payload</h2>
          </div>
          <div class="p-4 bg-[#0a0a0f] overflow-x-auto">
            <pre class="m-0 text-[13px] text-text-secondary font-mono leading-relaxed">{formatRaw(item.raw)}</pre>
          </div>
        </section>
      </div>

      <div class="grid gap-6">
        <section class="bg-surface border border-border-subtle rounded-soft overflow-hidden">
          <div class="p-4 border-b border-border-subtle bg-elevated">
            <h2 class="m-0 text-[14px] text-text-primary font-mono uppercase tracking-[0.05em]">Parsed Data</h2>
          </div>
          <div class="p-4">
            {#if item.data}
              <div class="grid gap-3">
                {#each Object.entries(item.data) as [key, value]}
                  <div>
                    <span class="block text-[11px] text-text-muted uppercase tracking-[0.05em] mb-1">{key}</span>
                    <span class="block text-[13px] text-text-primary font-mono break-all bg-elevated p-2 rounded border border-border-subtle">
                      {typeof value === 'object' ? JSON.stringify(value) : String(value)}
                    </span>
                  </div>
                {/each}
              </div>
            {:else}
              <p class="m-0 text-[13px] text-text-muted">Could not parse data from raw payload.</p>
            {/if}
          </div>
        </section>

        <section class="bg-surface border border-border-subtle rounded-soft overflow-hidden">
          <div class="p-4 border-b border-border-subtle bg-elevated">
            <h2 class="m-0 text-[14px] text-text-primary font-mono uppercase tracking-[0.05em]">Actions</h2>
          </div>
          <div class="p-4 grid gap-3">
            {#if queueName.startsWith('dlq:')}
              <button 
                onclick={() => void processAction('requeue')}
                class="w-full border border-accent-primary text-accent-primary hover:bg-accent-primary/10 transition-colors py-2.5 rounded text-[13px] font-bold cursor-pointer"
              >
                Requeue Item
              </button>
            {/if}
            <button 
              onclick={() => void processAction('delete')}
              class="w-full border border-danger text-danger hover:bg-danger/10 transition-colors py-2.5 rounded text-[13px] font-bold cursor-pointer"
            >
              Delete Item
            </button>
          </div>
        </section>
      </div>
    </div>
  {/if}
</main>
