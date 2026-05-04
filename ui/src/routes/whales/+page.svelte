<script lang="ts">
  import { onMount } from "svelte";
  import { fetchJson } from "$lib/api";
  import StatusBadge from "$lib/components/StatusBadge.svelte";

  interface WhaleWallet {
    id: number;
    address: string;
    name: string;
    weight: number;
    win_rate: number;
    roi: number;
    pnl: number;
    last_active: string | null;
    created_at: string | null;
    updated_at: string | null;
  }

  interface WalletListResponse {
    data: WhaleWallet[];
  }

  interface WalletDetailResponse {
    data: WhaleWallet;
  }

  interface WalletPayload {
    address: string;
    name: string;
    weight: number;
    winRate: number;
    roi: number;
    pnl: number;
    lastActive: string;
  }

  interface RefreshWalletResponse {
    data: WhaleWallet | null;
    source: "polymarket";
    pnl: number;
    lastActive: string | null;
  }

  let wallets = $state<WhaleWallet[]>([]);
  let loading = $state(true);
  let message = $state("");
  let errorMessage = $state("");
  let selectedWallet = $state<WhaleWallet | null>(null);
  let creating = $state(false);
  let editingId = $state<number | null>(null);
  let showFormModal = $state(false);
  let showDetailModal = $state(false);
  let saving = $state(false);
  let deletingId = $state<number | null>(null);
  let refreshingId = $state<number | null>(null);

  const emptyForm: WalletPayload = {
    address: "",
    name: "",
    weight: 1,
    winRate: 0,
    roi: 0,
    pnl: 0,
    lastActive: "",
  };

  let form = $state<WalletPayload>({ ...emptyForm });

  async function loadWallets(): Promise<void> {
    loading = true;
    try {
      const response = await fetchJson<WalletListResponse>(
        "/settings/whale/wallets",
      );
      wallets = response.data;
      if (selectedWallet) {
        selectedWallet =
          response.data.find((item) => item.id === selectedWallet?.id) || null;
      }
      errorMessage = "";
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  async function showWallet(id: number): Promise<void> {
    try {
      const response = await fetchJson<WalletDetailResponse>(
        `/settings/whale/wallets/${id}`,
      );
      selectedWallet = response.data;
      showDetailModal = true;
      message = "";
      errorMessage = "";
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    }
  }

  function startCreate(): void {
    creating = true;
    editingId = null;
    form = { ...emptyForm };
    showFormModal = true;
    message = "";
    errorMessage = "";
  }

  function startEdit(wallet: WhaleWallet): void {
    creating = false;
    editingId = wallet.id;
    form = {
      address: wallet.address,
      name: wallet.name,
      weight: wallet.weight,
      winRate: wallet.win_rate,
      roi: wallet.roi,
      pnl: wallet.pnl,
      lastActive: wallet.last_active || "",
    };
    showFormModal = true;
    message = "";
    errorMessage = "";
  }

  function cancelForm(): void {
    creating = false;
    editingId = null;
    form = { ...emptyForm };
    showFormModal = false;
  }

  function closeDetail(): void {
    showDetailModal = false;
    selectedWallet = null;
  }

  async function submitForm(): Promise<void> {
    if (!form.address.trim() || !form.name.trim()) {
      errorMessage = "Address dan Name wajib diisi.";
      return;
    }

    saving = true;
    try {
      if (creating) {
        await fetchJson<WalletDetailResponse>("/settings/whale/wallets", {
          method: "POST",
          body: JSON.stringify({
            ...form,
            lastActive: form.lastActive.trim() ? form.lastActive.trim() : null,
          }),
        });
        message = "Whale wallet berhasil ditambahkan.";
      } else if (editingId) {
        await fetchJson<WalletDetailResponse>(
          `/settings/whale/wallets/${editingId}`,
          {
            method: "PUT",
            body: JSON.stringify({
              ...form,
              lastActive: form.lastActive.trim()
                ? form.lastActive.trim()
                : null,
            }),
          },
        );
        message = "Whale wallet berhasil diperbarui.";
      } else {
        return;
      }

      await loadWallets();
      cancelForm();
      errorMessage = "";
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      saving = false;
    }
  }

  async function removeWallet(id: number): Promise<void> {
    if (!confirm("Hapus whale wallet ini?")) return;
    deletingId = id;
    try {
      await fetchJson<{ success: boolean }>(`/settings/whale/wallets/${id}`, {
        method: "DELETE",
      });
      if (selectedWallet?.id === id) selectedWallet = null;
      message = "Whale wallet berhasil dihapus.";
      errorMessage = "";
      await loadWallets();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      deletingId = null;
    }
  }

  async function refreshFromPolymarket(wallet: WhaleWallet): Promise<void> {
    refreshingId = wallet.id;
    try {
      const response = await fetchJson<RefreshWalletResponse>(
        `/settings/whale/wallets/${wallet.id}/refresh`,
        {
          method: "POST",
        },
      );
      await loadWallets();
      if (selectedWallet?.id === wallet.id) {
        await showWallet(wallet.id);
      }
      message = `Data ${wallet.name} di-refresh dari Polymarket (PnL: ${formatNumber(response.pnl)}).`;
      errorMessage = "";
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      refreshingId = null;
    }
  }

  function formatNumber(value: number): string {
    return new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 }).format(
      value,
    );
  }

  function formatDate(value: string | null): string {
    if (!value) return "-";
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? "-" : date.toLocaleString();
  }

  function formatRelativeTime(value: string | null): string {
    if (!value) return "-";
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return "-";

    const diffMs = date.getTime() - Date.now();
    const diffMinutes = Math.round(diffMs / 60000);

    if (Math.abs(diffMinutes) < 1) return "just now";

    const formatter = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
    if (Math.abs(diffMinutes) < 60) {
      return formatter.format(diffMinutes, "minute");
    }

    const diffHours = Math.round(diffMinutes / 60);
    if (Math.abs(diffHours) < 24) {
      return formatter.format(diffHours, "hour");
    }

    const diffDays = Math.round(diffHours / 24);
    return formatter.format(diffDays, "day");
  }

  onMount(() => {
    void loadWallets();
  });
</script>

<main class="grid gap-6">
  <header
    class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle"
  >
    <div class="flex items-center gap-4">
      <div
        class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center"
      >
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          class="text-[#12131a]"
        >
          <path
            d="M4 5h16v2H4V5zm0 6h10v2H4v-2zm0 6h16v2H4v-2z"
            fill="currentColor"
          />
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Whale Wallet</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">
          Kelola daftar wallet untuk strategi copy trade.
        </p>
      </div>
    </div>
    <div class="flex items-center gap-2">
      <button
        class="border border-border-subtle rounded-soft bg-elevated text-text-primary px-3 py-2 text-[12px] hover:border-border-active"
        onclick={() => void loadWallets()}
      >
        Refresh
      </button>
      <button
        class="border border-accent-primary rounded-soft bg-accent-primary text-accent-text px-3 py-2 text-[12px] font-semibold"
        onclick={startCreate}
      >
        + Tambah Wallet
      </button>
    </div>
  </header>

  {#if message}
    <section class="border border-success rounded-soft bg-surface p-4">
      <p class="m-0 text-text-primary text-[13px]">{message}</p>
    </section>
  {/if}

  {#if errorMessage}
    <section class="border border-danger rounded-soft bg-surface p-4">
      <p class="m-0 text-danger text-[13px]">Gagal: {errorMessage}</p>
    </section>
  {/if}

  <section class="border border-border-subtle rounded-soft bg-surface p-5">
    <div class="flex justify-between items-center mb-5">
      <div>
        <h2 class="m-0 text-[16px] text-text-primary">Daftar Whale Wallet</h2>
        <p class="mt-1 mb-0 text-[13px] text-text-secondary">
          Wallet sumber signal copy trade.
        </p>
      </div>
      <StatusBadge label={`${wallets.length} wallets`} variant="info" />
    </div>

    {#if loading}
      <p class="text-text-secondary">Memuat data wallet...</p>
    {:else if wallets.length === 0}
      <p class="text-text-secondary">Belum ada wallet.</p>
    {:else}
      <div class="overflow-x-auto">
        <table class="w-full border-collapse min-w-[900px]">
          <thead>
            <tr>
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >Name</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >Address</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >Weight</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >Win Rate</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >ROI</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >PnL</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0"
                >Last Active</th
              >
              <th
                class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pt-0"
                >Aksi</th
              >
            </tr>
          </thead>
          <tbody>
            {#each wallets as wallet}
              <tr
                class="border-b border-border-subtle last:border-b-0 hover:bg-elevated/20"
              >
                <td class="py-2 pr-3 text-text-primary text-[13px]"
                  >{wallet.name}</td
                >
                <td class="py-2 pr-3 text-text-secondary text-[13px] font-mono"
                  >{wallet.address}</td
                >
                <td class="py-2 pr-3 text-text-secondary text-[13px]"
                  >{formatNumber(wallet.weight)}</td
                >
                <td class="py-2 pr-3 text-text-secondary text-[13px]"
                  >{formatNumber(wallet.win_rate)}</td
                >
                <td class="py-2 pr-3 text-text-secondary text-[13px]"
                  >{formatNumber(wallet.roi)}</td
                >
                <td class="py-2 pr-3 text-text-secondary text-[13px]"
                  >{formatNumber(wallet.pnl)}</td
                >
                <td class="py-2 pr-3 text-text-secondary text-[13px]"
                  >{formatRelativeTime(wallet.last_active)}</td
                >
                <td class="py-2">
                  <div class="flex gap-2 flex-wrap">
                    <button
                      class="border border-border-subtle rounded-soft bg-elevated text-text-secondary px-2 py-1 text-[11px] hover:text-text-primary"
                      onclick={() => void showWallet(wallet.id)}>Show</button
                    >
                    <button
                      class="border border-border-subtle rounded-soft bg-elevated text-text-secondary px-2 py-1 text-[11px] hover:text-text-primary"
                      onclick={() => startEdit(wallet)}>Edit</button
                    >
                    <button
                      class="border border-border-subtle rounded-soft bg-elevated text-text-secondary px-2 py-1 text-[11px] hover:text-text-primary disabled:opacity-60"
                      disabled={refreshingId === wallet.id}
                      onclick={() => void refreshFromPolymarket(wallet)}
                      >{refreshingId === wallet.id
                        ? "Refreshing..."
                        : "Refresh PM"}</button
                    >
                    <button
                      class="border border-danger rounded-soft bg-transparent text-danger px-2 py-1 text-[11px] hover:bg-danger/10 disabled:opacity-60"
                      disabled={deletingId === wallet.id}
                      onclick={() => void removeWallet(wallet.id)}
                      >Delete</button
                    >
                  </div>
                </td>
              </tr>
            {/each}
          </tbody>
        </table>
      </div>
    {/if}
  </section>

  {#if showFormModal}
    <div
      class="fixed inset-0 z-[60] bg-[#05060a]/70 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <section
        class="w-full max-w-[620px] border border-border-subtle rounded-soft bg-surface p-5"
      >
        <div class="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">
              {creating
                ? "Tambah Wallet"
                : editingId
                  ? "Edit Wallet"
                  : "Form Wallet"}
            </h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">
              Isi data wallet yang akan dipakai copy trade.
            </p>
          </div>
          <button
            class="border border-border-subtle rounded-soft bg-elevated text-text-secondary px-2 py-1 text-[11px]"
            onclick={cancelForm}>Tutup</button
          >
        </div>
        <div class="grid gap-3">
          <label class="grid gap-1 text-[12px] text-text-secondary">
            Address
            <input
              class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
              bind:value={form.address}
              placeholder="0x..."
            />
          </label>
          <label class="grid gap-1 text-[12px] text-text-secondary">
            Name
            <input
              class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
              bind:value={form.name}
              placeholder="Whale name"
            />
          </label>
          <div class="grid grid-cols-2 gap-3">
            <label class="grid gap-1 text-[12px] text-text-secondary">
              Weight
              <input
                type="number"
                class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
                bind:value={form.weight}
              />
            </label>
            <label class="grid gap-1 text-[12px] text-text-secondary">
              Win Rate
              <input
                type="number"
                class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
                bind:value={form.winRate}
              />
            </label>
          </div>
          <div class="grid grid-cols-2 gap-3">
            <label class="grid gap-1 text-[12px] text-text-secondary">
              ROI
              <input
                type="number"
                class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
                bind:value={form.roi}
              />
            </label>
            <label class="grid gap-1 text-[12px] text-text-secondary">
              PnL
              <input
                type="number"
                class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
                bind:value={form.pnl}
              />
            </label>
          </div>
          <label class="grid gap-1 text-[12px] text-text-secondary">
            Last Active (ISO datetime, opsional)
            <input
              class="border border-border-subtle rounded-soft bg-canvas px-3 py-2 text-[13px] text-text-primary"
              bind:value={form.lastActive}
              placeholder="2026-01-01T08:00:00.000Z"
            />
          </label>
          <div class="flex gap-2 pt-1">
            <button
              class="px-3 py-2 rounded-soft bg-accent-primary border border-accent-primary text-accent-text font-semibold text-[13px] disabled:opacity-60"
              disabled={saving || (!creating && !editingId)}
              onclick={() => void submitForm()}
            >
              {saving ? "Menyimpan..." : "Simpan"}
            </button>
            <button
              class="px-3 py-2 rounded-soft bg-elevated border border-border-subtle text-text-secondary text-[13px]"
              onclick={cancelForm}>Batal</button
            >
          </div>
        </div>
      </section>
    </div>
  {/if}

  {#if showDetailModal && selectedWallet}
    <div
      class="fixed inset-0 z-[60] bg-[#05060a]/70 grid place-items-center p-4"
      role="dialog"
      aria-modal="true"
    >
      <section
        class="w-full max-w-[560px] border border-border-subtle rounded-soft bg-surface p-5"
      >
        <div class="flex items-start justify-between gap-3 mb-4">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Detail Wallet</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">
              Data wallet terbaru untuk copy trade.
            </p>
          </div>
          <button
            class="border border-border-subtle rounded-soft bg-elevated text-text-secondary px-2 py-1 text-[11px]"
            onclick={closeDetail}>Tutup</button
          >
        </div>
        <div class="grid gap-2 text-[13px]">
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">ID</span><span
              class="text-text-primary font-mono">{selectedWallet.id}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">Name</span><span
              class="text-text-primary">{selectedWallet.name}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">Address</span><span
              class="text-text-primary font-mono text-right"
              >{selectedWallet.address}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">Weight</span><span
              class="text-text-primary"
              >{formatNumber(selectedWallet.weight)}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">Win Rate</span><span
              class="text-text-primary"
              >{formatNumber(selectedWallet.win_rate)}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">ROI</span><span
              class="text-text-primary">{formatNumber(selectedWallet.roi)}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">PnL</span><span
              class="text-text-primary">{formatNumber(selectedWallet.pnl)}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">Last Active</span><span
              class="text-text-primary text-right"
              >{formatDate(selectedWallet.last_active)}</span
            >
          </div>
          <div class="flex justify-between gap-3">
            <span class="text-text-muted">Updated</span><span
              class="text-text-primary text-right"
              >{formatDate(selectedWallet.updated_at)}</span
            >
          </div>
        </div>
      </section>
    </div>
  {/if}
</main>
