<script lang="ts">
  import { fetchJson } from '$lib/api';
  import { onMount } from 'svelte';

  type ExecutionMode = 'read-only' | 'dry-run' | 'live';

  interface RolloutData {
    executionMode: ExecutionMode;
    dryRun: boolean;
    isReadOnly: boolean;
    rollout: {
      tradeProcessingEnabled: boolean;
      fusionProcessingEnabled: boolean;
      executionProcessingEnabled: boolean;
      orderSyncEnabled: boolean;
    };
    source: string;
    loadedAt: string;
    storage: {
      table: string;
      keys: {
        executionMode: string;
        tradeProcessingEnabled: string;
        fusionProcessingEnabled: string;
        executionProcessingEnabled: string;
        orderSyncEnabled: string;
      };
    };
  }

  interface RolloutSettingsResponse {
    data: RolloutData;
  }

  let current = $state<RolloutData | null>(null);
  let mode = $state<ExecutionMode>('read-only');
  let trade = $state(true);
  let fusion = $state(true);
  let execution = $state(true);
  let orderSync = $state(true);
  let loading = $state(true);
  let message = $state('');
  let errorMessage = $state('');

  function applyFormState(data: RolloutData): void {
    mode = data.executionMode;
    trade = data.rollout.tradeProcessingEnabled;
    fusion = data.rollout.fusionProcessingEnabled;
    execution = data.rollout.executionProcessingEnabled;
    orderSync = data.rollout.orderSyncEnabled;
  }

  async function loadRollout(): Promise<void> {
    try {
      const response = await fetchJson<RolloutSettingsResponse>('/settings/polymarket/rollout');
      current = response.data;
      applyFormState(response.data);
      errorMessage = '';
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  async function updateRollout(): Promise<void> {
    message = '';
    errorMessage = '';
    try {
      const response = await fetchJson<RolloutSettingsResponse>('/settings/polymarket/rollout', {
        method: 'PUT',
        headers: { 'x-actor': 'ui-operator' },
        body: JSON.stringify({ executionMode: mode, tradeProcessingEnabled: trade, fusionProcessingEnabled: fusion, executionProcessingEnabled: execution, orderSyncEnabled: orderSync }),
      });
      current = response.data;
      message = 'Rollout settings berhasil diupdate';
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  async function resetRollout(): Promise<void> {
    message = '';
    errorMessage = '';
    try {
      const response = await fetchJson<RolloutSettingsResponse>('/settings/polymarket/rollout/reset', {
        method: 'POST',
        headers: { 'x-actor': 'ui-operator' },
      });
      current = response.data;
      applyFormState(response.data);
      message = 'Override runtime berhasil di-reset ke default database';
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  onMount(() => { void loadRollout(); });
</script>

<main class="grid gap-6">
  <header class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle">
    <div class="flex items-center gap-4">
      <div class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" class="text-[#12131a]">
          <path d="M10.343 3.94c.09-.542.56-.94 1.11-.94h1.093c.55 0 1.02.398 1.11.94l.149.894c.07.424.384.764.78.93.398.164.855.142 1.205-.108l.737-.527a1.125 1.125 0 011.45.12l.773.774c.39.389.44 1.002.12 1.45l-.527.737c-.25.35-.272.806-.107 1.204.165.397.505.71.93.78l.893.15c.543.09.94.559.94 1.109v1.094c0 .55-.397 1.02-.94 1.11l-.894.149c-.424.07-.764.383-.929.78-.165.398-.143.854.107 1.204l.527.738c.32.447.269 1.06-.12 1.45l-.774.773a1.125 1.125 0 01-1.449.12l-.738-.527c-.35-.25-.806-.272-1.203-.107-.398.165-.71.505-.781.929l-.149.894c-.09.542-.56.94-1.11.94h-1.094c-.55 0-1.019-.398-1.11-.94l-.148-.894c-.071-.424-.384-.764-.781-.93-.398-.164-.854-.142-1.204.108l-.738.527c-.447.32-1.06.269-1.45-.12l-.773-.774a1.125 1.125 0 01-.12-1.45l.527-.737c.25-.35.273-.806.108-1.204-.165-.397-.505-.71-.93-.78l-.894-.15c-.542-.09-.94-.56-.94-1.109v-1.094c0-.55.398-1.02.94-1.11l.894-.149c.424-.07.765-.383.93-.78.165-.398.143-.854-.107-1.204l-.527-.738a1.125 1.125 0 01.12-1.45l.773-.773a1.125 1.125 0 011.45-.12l.737.527c.35.25.807.272 1.204.107.397-.165.71-.505.78-.929l.15-.894z" stroke="currentColor" stroke-width="2" fill="currentColor" opacity="0.2"/>
          <path d="M10.343 3.94c.09-.542.56-.94 1.11-.94h1.093c.55 0 1.02.398 1.11.94l.149.894c.07.424.384.764.78.93.398.164.855.142 1.205-.108l.737-.527a1.125 1.125 0 011.45.12l.773.774c.39.389.44 1.002.12 1.45l-.527.737c-.25.35-.272.806-.107 1.204.165.397.505.71.93.78l.893.15c.543.09.94.559.94 1.109v1.094c0 .55-.397 1.02-.94 1.11l-.894.149c-.424.07-.764.383-.929.78-.165.398-.143.854.107 1.204l.527.738c.32.447.269 1.06-.12 1.45l-.774.773a1.125 1.125 0 01-1.449.12l-.738-.527c-.35-.25-.806-.272-1.203-.107-.398.165-.71.505-.781.929l-.149.894c-.09.542-.56.94-1.11.94h-1.094c-.55 0-1.019-.398-1.11-.94l-.148-.894c-.071-.424-.384-.764-.781-.93-.398-.164-.854-.142-1.204.108l-.738.527c-.447.32-1.06.269-1.45-.12l-.773-.774a1.125 1.125 0 01-.12-1.45l.527-.737c.25-.35.273-.806.108-1.204-.165-.397-.505-.71-.93-.78l-.894-.15c-.542-.09-.94-.56-.94-1.109v-1.094c0-.55.398-1.02.94-1.11l.894-.149c.424-.07.765-.383.93-.78.165-.398.143-.854-.107-1.204l-.527-.738a1.125 1.125 0 01.12-1.45l.773-.773a1.125 1.125 0 011.45-.12l.737.527c.35.25.807.272 1.204.107.397-.165.71-.505.78-.929l.15-.894z" stroke="currentColor" stroke-width="2"/>
          <path d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" stroke="currentColor" stroke-width="2"/>
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Runtime Control</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Kontrol mode operasional dan flag runtime sistem</p>
      </div>
    </div>
  </header>

  {#if loading}
    <section class="border border-border-subtle rounded-soft bg-surface p-4"><p class="text-text-secondary">Memuat rollout settings...</p></section>
  {:else}
    <section class="border border-border-subtle rounded-soft bg-surface p-5 grid gap-4">
      <div class="flex justify-between items-center">
        <div>
          <h2 class="m-0 text-[16px] text-text-primary">Mode</h2>
          <p class="mt-1 mb-0 text-[13px] text-text-secondary">Execution mode untuk sistem</p>
        </div>
        <select class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 w-[220px] font-mono text-[13px] transition-colors duration-150 focus:outline-none focus:border-accent-primary cursor-pointer" bind:value={mode}>
          <option value="read-only">read-only</option>
          <option value="dry-run">dry-run</option>
          <option value="live">live</option>
        </select>
      </div>

      <div>
        <h2 class="m-0 mb-3 text-[16px] text-text-primary">Flags</h2>
        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {#each [
            { bind: trade, key: 'tradeProcessingEnabled', label: 'Trade Processing' },
            { bind: fusion, key: 'fusionProcessingEnabled', label: 'Fusion Processing' },
            { bind: execution, key: 'executionProcessingEnabled', label: 'Execution Processing' },
            { bind: orderSync, key: 'orderSyncEnabled', label: 'Order Sync' },
          ] as flag}
            <label class="flex gap-3 items-center cursor-pointer p-3 rounded-soft bg-elevated border border-border-subtle hover:border-border-active transition-colors duration-150">
              <input class="accent-accent-primary cursor-pointer" type="checkbox" bind:checked={flag.bind} />
              <span class="text-[13px] text-text-primary font-label">{flag.label}</span>
            </label>
          {/each}
        </div>
      </div>

      <div class="flex gap-2 pt-2">
        <button class="border border-accent-primary rounded-soft bg-accent-primary text-accent-text px-4 py-2 font-label text-[13px] font-semibold cursor-pointer hover:bg-accent-hover transition-colors duration-150" onclick={() => void updateRollout()}>Simpan Perubahan</button>
        <button class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-4 py-2 font-label text-[13px] cursor-pointer hover:bg-highest transition-colors duration-150" onclick={() => void resetRollout()}>Reset Override</button>
      </div>
    </section>

    <section class="border border-border-subtle rounded-soft bg-surface p-5">
      <h2 class="m-0 mb-4 text-[16px] text-text-primary">Current Settings</h2>
      {#if current}
        <div class="grid gap-3">
          {#each [
            { label: 'Execution Mode', value: current.executionMode },
            { label: 'Source', value: current.source },
            { label: 'Loaded At', value: current.loadedAt },
          ] as row}
            <div class="flex justify-between items-center p-3 rounded-soft bg-elevated border border-border-subtle">
              <span class="text-[12px] text-text-muted font-label uppercase tracking-[0.05em]">{row.label}</span>
              <span class="text-[13px] text-text-primary font-mono">{row.value}</span>
            </div>
          {/each}
        </div>
      {/if}
    </section>

    <section class="border border-border-subtle rounded-soft bg-surface p-5">
      <h2 class="m-0 mb-4 text-[16px] text-text-primary">Storage</h2>
      {#if current}
        <div class="grid gap-3">
          <div class="flex justify-between items-center p-3 rounded-soft bg-elevated border border-border-subtle">
            <span class="text-[12px] text-text-muted font-label uppercase tracking-[0.05em]">Table</span>
            <span class="text-[13px] text-text-primary font-mono">{current.storage.table}</span>
          </div>
          <div class="overflow-x-auto">
            <table class="w-full border-collapse min-w-[620px]">
              <thead>
                <tr>
                  <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Setting</th>
                  <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">DB Key</th>
                  <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pt-0">Current Value</th>
                </tr>
              </thead>
              <tbody>
                {#each [
                  { label: 'Execution Mode', key: current.storage.keys.executionMode, value: current.executionMode },
                  { label: 'Trade Processing', key: current.storage.keys.tradeProcessingEnabled, value: String(current.rollout.tradeProcessingEnabled) },
                  { label: 'Fusion Processing', key: current.storage.keys.fusionProcessingEnabled, value: String(current.rollout.fusionProcessingEnabled) },
                  { label: 'Execution Processing', key: current.storage.keys.executionProcessingEnabled, value: String(current.rollout.executionProcessingEnabled) },
                  { label: 'Order Sync', key: current.storage.keys.orderSyncEnabled, value: String(current.rollout.orderSyncEnabled) },
                ] as row}
                  <tr class="border-b border-border-subtle last:border-b-0">
                    <td class="py-2 pr-3 text-text-primary text-[13px]">{row.label}</td>
                    <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono">{row.key}</td>
                    <td class="py-2 text-text-secondary text-[13px] font-mono">{row.value}</td>
                  </tr>
                {/each}
              </tbody>
            </table>
          </div>
        </div>
      {/if}
    </section>

    {#if message}
      <section class="border border-success rounded-soft bg-surface p-4"><p class="m-0 text-text-primary text-[13px]">{message}</p></section>
    {/if}

    {#if errorMessage}
      <section class="border border-danger rounded-soft bg-surface p-4"><p class="m-0 text-danger text-[13px]">Gagal: {errorMessage}</p></section>
    {/if}
  {/if}
</main>
