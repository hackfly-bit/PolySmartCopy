<script lang="ts">
  import { onMount } from 'svelte';
  import { fetchJson } from '$lib/api';
  import StatusBadge from '$lib/components/StatusBadge.svelte';

  interface PolymarketAccount {
    id: number;
    name: string;
    account_slug: string;
    wallet_address: string | null;
    credential_status: string;
    is_active: boolean;
    priority: number;
    risk_profile: string;
    last_balance_usd: number;
    last_balance_refreshed_at: string | null;
    last_validated_at: string | null;
    last_error_code: string | null;
    max_exposure_usd: number | string | null;
    max_order_size: number | string | null;
    cooldown_seconds: number;
    last_rotated_at: string | null;
    cooldown_until: string | null;
    auth_failure_count: number;
    rate_limit_hit_count: number;
    max_open_positions: number;
    max_open_positions_per_market: number;
    max_order_size_in_usd: number | string;
    daily_limit_mode: string;
    max_daily_loss_position: number | string;
    max_daily_win_position: number | string;
    api_key?: string | null;
    api_secret?: string | null;
    api_passphrase?: string | null;
    funder_address?: string | null;
    signature_type?: number;
  }

  interface AccountListResponse {
    data: PolymarketAccount[];
  }

  interface AccountDetailResponse {
    data: PolymarketAccount;
  }

  interface CreateUpdatePayload {
    name: string;
    accountSlug?: string;
    walletAddress?: string | null;
    apiKey?: string | null;
    apiSecret?: string | null;
    apiPassphrase?: string | null;
    priority?: number;
    funderAddress?: string | null;
    signatureType?: number;
    credentialStatus?: string;
    isActive?: boolean;
    riskProfile?: string;
    maxExposureUsd?: number;
    maxOrderSize?: number;
    cooldownSeconds?: number;
    lastRotatedAt?: string | null;
    cooldownUntil?: string | null;
    authFailureCount?: number;
    rateLimitHitCount?: number;
    maxOpenPositions?: number;
    maxOpenPositionsPerMarket?: number;
    maxOrderSizeInUsd?: number;
    dailyLimitMode?: string;
    maxDailyLossPosition?: number;
    maxDailyWinPosition?: number;
    lastErrorCode?: string | null;
  }

  interface HealthResponse {
    status: string;
    checks: {
      clob: string;
      credential: string;
      trading: string;
    };
    account: {
      accountSlug: string;
      priority: number;
      riskProfile: string;
      lastBalanceUsd: number;
      lastBalanceRefreshedAt: string | null;
      lastValidatedAt: string | null;
    };
    serverTime: number | null;
  }

  interface RefreshBalanceResponse {
    source: 'polymarket';
    balance: number;
    allowance: number;
    refreshedAt: string;
    data: PolymarketAccount;
  }

  let accounts = $state<PolymarketAccount[]>([]);
  let loading = $state(true);
  let errorMessage = $state('');
  let message = $state('');
  let actionLoading = $state<Record<string, boolean>>({});

  let showFormModal = $state(false);
  let selectedAccount = $state<PolymarketAccount | null>(null);
  let formMode = $state<'create' | 'edit' | null>(null);
  let activeFormSlug = $state<string | null>(null);

  const defaultForm = (): CreateUpdatePayload => ({
    name: '',
    accountSlug: '',
    walletAddress: '',
    apiKey: '',
    apiSecret: '',
    apiPassphrase: '',
    priority: 100,
    funderAddress: '',
    signatureType: 1,
    credentialStatus: 'unknown',
    isActive: false,
    riskProfile: 'balanced',
    maxExposureUsd: 0,
    maxOrderSize: 0,
    cooldownSeconds: 0,
    lastRotatedAt: '',
    cooldownUntil: '',
    authFailureCount: 0,
    rateLimitHitCount: 0,
    maxOpenPositions: 50,
    maxOpenPositionsPerMarket: 10,
    maxOrderSizeInUsd: 1000,
    dailyLimitMode: 'soft',
    maxDailyLossPosition: 500,
    maxDailyWinPosition: 500,
    lastErrorCode: '',
  });
  let formState = $state<CreateUpdatePayload>(defaultForm());

  function actionKey(slug: string, action: string): string {
    return `${slug}:${action}`;
  }

  function setActionLoading(slug: string, action: string, value: boolean): void {
    actionLoading = { ...actionLoading, [actionKey(slug, action)]: value };
  }

  function isActionLoading(slug: string, action: string): boolean {
    return actionLoading[actionKey(slug, action)] === true;
  }

  function credentialVariant(status: string): 'success' | 'warning' | 'danger' | 'neutral' {
    if (status === 'valid') return 'success';
    if (status === 'unknown' || status === 'rotated') return 'warning';
    if (status === 'invalid' || status === 'revoked') return 'danger';
    return 'neutral';
  }

  function fmtDate(value: string | null): string {
    return value ? new Date(value).toLocaleString() : '-';
  }

  function fmtNumber(value: number | string | null | undefined, fractionDigits = 2): string {
    const parsed = Number(value ?? 0);
    if (!Number.isFinite(parsed)) return '-';
    return parsed.toLocaleString('en-US', {
      minimumFractionDigits: fractionDigits,
      maximumFractionDigits: fractionDigits,
    });
  }

  function normalizeOptional(value: string | null | undefined): string | null {
    const text = (value || '').trim();
    return text.length > 0 ? text : null;
  }

  function toDateTimeLocal(value: string | null | undefined): string {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const pad = (input: number): string => String(input).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  function toIsoOrNull(value: string | null | undefined): string | null {
    const text = (value || '').trim();
    if (!text) return null;
    const date = new Date(text);
    return Number.isNaN(date.getTime()) ? null : date.toISOString();
  }

  async function loadAccounts(): Promise<void> {
    try {
      const response = await fetchJson<AccountListResponse>('/settings/polymarket/accounts');
      accounts = response.data;
      errorMessage = '';
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      loading = false;
    }
  }

  async function showAccountDetail(accountSlug: string): Promise<void> {
    setActionLoading(accountSlug, 'show', true);
    message = '';
    errorMessage = '';
    try {
      const response = await fetchJson<AccountDetailResponse>(`/settings/polymarket/accounts/${accountSlug}`);
      selectedAccount = response.data;
      formMode = null;
      showFormModal = false;
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      setActionLoading(accountSlug, 'show', false);
    }
  }

  function startCreate(): void {
    showFormModal = true;
    formMode = 'create';
    activeFormSlug = null;
    selectedAccount = null;
    formState = defaultForm();
  }

  function startEdit(account: PolymarketAccount): void {
    showFormModal = true;
    formMode = 'edit';
    selectedAccount = null;
    activeFormSlug = account.account_slug;
    formState = {
      name: account.name,
      accountSlug: account.account_slug,
      walletAddress: account.wallet_address || '',
      apiKey: '',
      apiSecret: '',
      apiPassphrase: '',
      priority: account.priority,
      funderAddress: account.funder_address || '',
      signatureType: account.signature_type || 1,
      credentialStatus: account.credential_status || 'unknown',
      isActive: account.is_active,
      riskProfile: account.risk_profile || 'balanced',
      maxExposureUsd: Number(account.max_exposure_usd || 0),
      maxOrderSize: Number(account.max_order_size || 0),
      cooldownSeconds: account.cooldown_seconds || 0,
      lastRotatedAt: toDateTimeLocal(account.last_rotated_at),
      cooldownUntil: toDateTimeLocal(account.cooldown_until),
      authFailureCount: account.auth_failure_count || 0,
      rateLimitHitCount: account.rate_limit_hit_count || 0,
      maxOpenPositions: account.max_open_positions || 0,
      maxOpenPositionsPerMarket: account.max_open_positions_per_market || 0,
      maxOrderSizeInUsd: Number(account.max_order_size_in_usd || 0),
      dailyLimitMode: account.daily_limit_mode || 'soft',
      maxDailyLossPosition: Number(account.max_daily_loss_position || 0),
      maxDailyWinPosition: Number(account.max_daily_win_position || 0),
      lastErrorCode: account.last_error_code || '',
    };
  }

  function cancelForm(): void {
    showFormModal = false;
    formMode = null;
    activeFormSlug = null;
    formState = defaultForm();
  }

  function closeDetail(): void {
    selectedAccount = null;
  }

  async function submitForm(): Promise<void> {
    message = '';
    errorMessage = '';
    const actionSlug = activeFormSlug || 'create';
    setActionLoading(actionSlug, 'edit', true);
    try {
      const payload: CreateUpdatePayload = {
        name: formState.name.trim(),
        accountSlug: (formState.accountSlug || '').trim(),
        walletAddress: normalizeOptional(formState.walletAddress || null),
        apiKey: normalizeOptional(formState.apiKey || null),
        apiSecret: normalizeOptional(formState.apiSecret || null),
        apiPassphrase: normalizeOptional(formState.apiPassphrase || null),
        priority: Number(formState.priority || 100),
        funderAddress: normalizeOptional(formState.funderAddress || null),
        signatureType: Number(formState.signatureType || 1),
        credentialStatus: (formState.credentialStatus || 'unknown').trim(),
        isActive: Boolean(formState.isActive),
        riskProfile: (formState.riskProfile || 'balanced').trim(),
        maxExposureUsd: Number(formState.maxExposureUsd || 0),
        maxOrderSize: Number(formState.maxOrderSize || 0),
        cooldownSeconds: Number(formState.cooldownSeconds || 0),
        lastRotatedAt: toIsoOrNull(formState.lastRotatedAt),
        cooldownUntil: toIsoOrNull(formState.cooldownUntil),
        authFailureCount: Number(formState.authFailureCount || 0),
        rateLimitHitCount: Number(formState.rateLimitHitCount || 0),
        maxOpenPositions: Number(formState.maxOpenPositions || 0),
        maxOpenPositionsPerMarket: Number(formState.maxOpenPositionsPerMarket || 0),
        maxOrderSizeInUsd: Number(formState.maxOrderSizeInUsd || 0),
        dailyLimitMode: (formState.dailyLimitMode || 'soft').trim(),
        maxDailyLossPosition: Number(formState.maxDailyLossPosition || 0),
        maxDailyWinPosition: Number(formState.maxDailyWinPosition || 0),
        lastErrorCode: normalizeOptional(formState.lastErrorCode || null),
      };

      if (formMode === 'create') {
        await fetchJson<AccountDetailResponse>('/settings/polymarket/accounts', {
          method: 'POST',
          headers: { 'x-actor': 'ui-operator' },
          body: JSON.stringify(payload),
        });
        message = `Akun ${payload.accountSlug} berhasil ditambahkan`;
      } else if (formMode === 'edit' && activeFormSlug) {
        await fetchJson<AccountDetailResponse>(`/settings/polymarket/accounts/${activeFormSlug}`, {
          method: 'PUT',
          headers: { 'x-actor': 'ui-operator' },
          body: JSON.stringify(payload),
        });
        message = `Akun ${activeFormSlug} berhasil diupdate`;
      }

      cancelForm();
      await loadAccounts();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      setActionLoading(actionSlug, 'edit', false);
    }
  }

  async function deleteAccount(accountSlug: string): Promise<void> {
    const ok = confirm(`Hapus akun ${accountSlug}?`);
    if (!ok) return;

    setActionLoading(accountSlug, 'delete', true);
    message = '';
    errorMessage = '';
    try {
      await fetchJson<{ success: boolean }>(`/settings/polymarket/accounts/${accountSlug}`, {
        method: 'DELETE',
        headers: { 'x-actor': 'ui-operator' },
      });
      message = `Akun ${accountSlug} berhasil dihapus`;
      if (selectedAccount?.account_slug === accountSlug) {
        selectedAccount = null;
      }
      if (activeFormSlug === accountSlug) {
        cancelForm();
      }
      await loadAccounts();
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      setActionLoading(accountSlug, 'delete', false);
    }
  }

  async function runQuickAction(
    accountSlug: string,
    action: 'select' | 'validate' | 'enable-trading' | 'disable-trading' | 'health' | 'refresh-balance'
  ): Promise<void> {
    setActionLoading(accountSlug, action, true);
    message = '';
    errorMessage = '';
    try {
      if (action === 'select') {
        await fetchJson('/settings/polymarket/select-account', {
          method: 'POST',
          headers: { 'x-actor': 'ui-operator' },
          body: JSON.stringify({ account: accountSlug }),
        });
        message = `Akun aktif berpindah ke ${accountSlug}`;
      } else if (action === 'validate') {
        const response = await fetchJson<{ valid: boolean; error?: string }>(`/settings/polymarket/accounts/${accountSlug}/validate`, {
          method: 'POST',
          headers: { 'x-actor': 'ui-operator' },
        });
        message = response.valid
          ? `Validasi akun ${accountSlug} berhasil`
          : `Validasi gagal: ${response.error || 'invalid credentials'}`;
      } else if (action === 'health') {
        const response = await fetchJson<HealthResponse>(`/settings/polymarket/accounts/${accountSlug}/health`);
        message = `Health ${accountSlug}: CLOB ${response.checks.clob}, Credential ${response.checks.credential}, Trading ${response.checks.trading}`;
      } else if (action === 'refresh-balance') {
        const response = await fetchJson<RefreshBalanceResponse>(`/settings/polymarket/accounts/${accountSlug}/refresh-balance`, {
          method: 'POST',
          headers: { 'x-actor': 'ui-operator' },
        });
        message = `Balance ${accountSlug} diupdate dari Polymarket: $${response.balance.toLocaleString('en-US', { maximumFractionDigits: 4 })}`;
      } else {
        await fetchJson(`/settings/polymarket/accounts/${accountSlug}/${action}`, {
          method: 'POST',
          headers: { 'x-actor': 'ui-operator' },
        });
        message = `Aksi ${action} untuk ${accountSlug} berhasil`;
      }

      await loadAccounts();
      if (selectedAccount?.account_slug === accountSlug) {
        await showAccountDetail(accountSlug);
      }
      if (activeFormSlug === accountSlug && formMode === 'edit') {
        const refreshed = accounts.find((item) => item.account_slug === accountSlug);
        if (refreshed) startEdit(refreshed);
      }
    } catch (error) {
      errorMessage = error instanceof Error ? error.message : String(error);
    } finally {
      setActionLoading(accountSlug, action, false);
    }
  }

  onMount(() => {
    void loadAccounts();
  });
</script>

<main class="grid gap-6">
  <header class="flex flex-col md:flex-row md:items-start justify-between gap-4 p-6 rounded-soft bg-surface border border-border-subtle">
    <div class="flex items-center gap-4">
      <div class="w-12 h-12 rounded-soft bg-accent-primary grid place-items-center">
        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" class="text-[#12131a]">
          <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" fill="currentColor" />
        </svg>
      </div>
      <div>
        <h1 class="m-0 text-[24px] text-text-primary">Akun Setting</h1>
        <p class="mt-1 mb-0 text-[14px] text-text-secondary">Tambah, edit, lihat detail, hapus akun, dan update balance langsung dari Polymarket</p>
      </div>
    </div>
    <div class="flex items-center gap-2">
      <button class="px-3 py-2 rounded-soft bg-elevated border border-border-subtle text-[13px] font-label text-text-secondary hover:text-text-primary hover:border-border-active transition-all duration-150" onclick={() => void loadAccounts()}>Refresh</button>
      <button class="px-3 py-2 rounded-soft bg-accent-primary border border-accent-primary text-[13px] font-label font-semibold text-accent-text hover:bg-accent-hover transition-all duration-150" onclick={startCreate}>Tambah Akun</button>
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

  {#if loading}
    <section class="border border-border-subtle rounded-soft bg-surface p-4">
      <p class="text-text-secondary">Memuat daftar akun...</p>
    </section>
  {:else}
    <section class="border border-border-subtle rounded-soft bg-surface p-5">
      <div class="flex justify-between items-center mb-5">
        <div>
          <h2 class="m-0 text-[16px] text-text-primary">Daftar Accounts</h2>
          <p class="mt-1 mb-0 text-[13px] text-text-secondary">CRUD akun + aksi cepat Polymarket</p>
        </div>
        <StatusBadge label={`${accounts.length} accounts`} variant="info" />
      </div>

      {#if accounts.length === 0}
        <p class="text-text-secondary">Belum ada akun.</p>
      {:else}
        <div class="grid gap-3 md:hidden">
          {#each accounts as account}
            <article class="border border-border-subtle rounded-soft bg-elevated p-3 grid gap-3">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <p class="m-0 text-[14px] text-text-primary font-semibold">{account.name}</p>
                  <p class="mt-0.5 mb-0 text-[11px] text-text-muted font-mono">{account.account_slug}</p>
                </div>
                <StatusBadge label={account.is_active ? 'enabled' : 'disabled'} variant={account.is_active ? 'success' : 'neutral'} />
              </div>

              <div class="grid grid-cols-2 gap-2 text-[12px]">
                <div><span class="text-text-muted">Priority:</span> <span class="text-text-primary font-mono">{account.priority}</span></div>
                <div><span class="text-text-muted">Risk:</span> <span class="text-text-primary font-mono">{account.risk_profile || '-'}</span></div>
                <div><span class="text-text-muted">Balance:</span> <span class="text-text-primary font-mono">${fmtNumber(account.last_balance_usd)}</span></div>
                <div><span class="text-text-muted">Cred:</span> <span class="text-text-primary">{account.credential_status}</span></div>
                <div><span class="text-text-muted">Max Exp:</span> <span class="text-text-primary font-mono">{fmtNumber(account.max_exposure_usd)}</span></div>
                <div><span class="text-text-muted">Max USD:</span> <span class="text-text-primary font-mono">{fmtNumber(account.max_order_size_in_usd)}</span></div>
              </div>

              <details class="relative">
                <summary class="list-none inline-flex cursor-pointer items-center gap-2 border border-border-subtle rounded-soft bg-surface px-3 py-2 text-[12px] text-text-secondary hover:text-text-primary">
                  Actions
                </summary>
                <div class="mt-2 grid gap-1 rounded-soft border border-border-subtle bg-surface p-2">
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'show')} onclick={() => void showAccountDetail(account.account_slug)}>Show</button>
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" onclick={() => startEdit(account)}>Edit</button>
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'refresh-balance')} onclick={() => void runQuickAction(account.account_slug, 'refresh-balance')}>Update Balance</button>
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'validate')} onclick={() => void runQuickAction(account.account_slug, 'validate')}>Validate</button>
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'health')} onclick={() => void runQuickAction(account.account_slug, 'health')}>Health</button>
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'select')} onclick={() => void runQuickAction(account.account_slug, 'select')}>Select</button>
                  {#if account.is_active}
                    <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'disable-trading')} onclick={() => void runQuickAction(account.account_slug, 'disable-trading')}>Disable Trading</button>
                  {:else}
                    <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'enable-trading')} onclick={() => void runQuickAction(account.account_slug, 'enable-trading')}>Enable Trading</button>
                  {/if}
                  <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-danger hover:bg-danger-bg" disabled={isActionLoading(account.account_slug, 'delete')} onclick={() => void deleteAccount(account.account_slug)}>Delete</button>
                </div>
              </details>
            </article>
          {/each}
        </div>

        <div class="hidden md:block overflow-x-auto">
          <table class="w-full border-collapse min-w-[1080px]">
            <thead>
              <tr>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Name</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Slug</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Credential</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Balance USD</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Limits</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Validated</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pr-3 pt-0">Trading</th>
                <th class="text-left text-[11px] font-label font-semibold uppercase tracking-[0.05em] text-text-muted pb-3 pt-0">Aksi</th>
              </tr>
            </thead>
            <tbody>
              {#each accounts as account}
                <tr class="border-b border-border-subtle last:border-b-0 hover:bg-elevated transition-colors duration-100">
                  <td class="py-3 pr-3 text-text-primary text-[13px]">
                    <div class="flex items-center gap-2">
                      <span>{account.name}</span>
                      {#if account.is_active}
                        <StatusBadge label="active" variant="info" />
                      {/if}
                    </div>
                    <span class="text-[11px] text-text-muted font-mono">#{account.priority} · {account.risk_profile || '-'}</span>
                  </td>
                  <td class="py-3 pr-3 text-text-secondary text-[13px] font-mono">{account.account_slug}</td>
                  <td class="py-3 pr-3">
                    <div class="grid gap-1">
                      <StatusBadge label={account.credential_status} variant={credentialVariant(account.credential_status)} />
                      {#if account.last_error_code}
                        <span class="text-[10px] text-danger">{account.last_error_code}</span>
                      {/if}
                    </div>
                  </td>
                  <td class="py-3 pr-3 text-text-primary text-[13px] font-mono">${fmtNumber(account.last_balance_usd)}</td>
                  <td class="py-3 pr-3 text-text-muted text-[12px]">
                    <div class="grid gap-0.5">
                      <span class="font-mono">exp ${fmtNumber(account.max_exposure_usd)}</span>
                      <span class="font-mono">ord ${fmtNumber(account.max_order_size_in_usd)}</span>
                      <span class="font-mono">pos {account.max_open_positions}/{account.max_open_positions_per_market}</span>
                    </div>
                  </td>
                  <td class="py-3 pr-3 text-text-muted text-[12px] font-mono">{fmtDate(account.last_validated_at)}</td>
                  <td class="py-3 pr-3">
                    <StatusBadge label={account.is_active ? 'enabled' : 'disabled'} variant={account.is_active ? 'success' : 'neutral'} />
                  </td>
                  <td class="py-3 align-top">
                    <details class="grid gap-2">
                      <summary class="list-none inline-flex cursor-pointer items-center gap-2 border border-border-subtle rounded-soft bg-elevated px-3 py-1.5 text-[12px] text-text-secondary hover:text-text-primary">
                        Actions
                      </summary>
                      <div class="min-w-[180px] grid gap-1 rounded-soft border border-border-subtle bg-surface p-2">
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'show')} onclick={() => void showAccountDetail(account.account_slug)}>Show</button>
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" onclick={() => startEdit(account)}>Edit</button>
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'refresh-balance')} onclick={() => void runQuickAction(account.account_slug, 'refresh-balance')}>Update Balance</button>
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'validate')} onclick={() => void runQuickAction(account.account_slug, 'validate')}>Validate</button>
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'health')} onclick={() => void runQuickAction(account.account_slug, 'health')}>Health</button>
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'select')} onclick={() => void runQuickAction(account.account_slug, 'select')}>Select</button>
                        {#if account.is_active}
                          <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'disable-trading')} onclick={() => void runQuickAction(account.account_slug, 'disable-trading')}>Disable Trading</button>
                        {:else}
                          <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-text-secondary hover:bg-elevated hover:text-text-primary" disabled={isActionLoading(account.account_slug, 'enable-trading')} onclick={() => void runQuickAction(account.account_slug, 'enable-trading')}>Enable Trading</button>
                        {/if}
                        <button class="text-left px-2 py-1.5 rounded-soft text-[12px] text-danger hover:bg-danger-bg" disabled={isActionLoading(account.account_slug, 'delete')} onclick={() => void deleteAccount(account.account_slug)}>Delete</button>
                      </div>
                    </details>
                  </td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      {/if}
    </section>
  {/if}

  {#if showFormModal}
    <div class="fixed inset-0 z-[60] bg-[#05060a]/70 grid place-items-center p-4" role="dialog" aria-modal="true">
      <section class="w-full max-w-[920px] border border-border-subtle rounded-soft bg-surface p-5 grid gap-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">{formMode === 'create' ? 'Tambah Akun Baru' : `Edit Akun: ${activeFormSlug}`}</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Form create dan edit sekarang memakai field lengkap untuk credential, trading status, dan risk guard.</p>
          </div>
          <button class="px-3 py-1.5 rounded-soft bg-elevated border border-border-subtle text-[12px] text-text-secondary hover:text-text-primary" onclick={cancelForm}>Tutup</button>
        </div>
        <div class="grid gap-4 max-h-[75vh] overflow-y-auto pr-1">
          <section class="grid gap-3">
            <div>
              <h3 class="m-0 text-[14px] text-text-primary">Basic</h3>
              <p class="mt-1 mb-0 text-[12px] text-text-muted">Identitas akun, status trading, dan parameter utama.</p>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <label class="grid gap-1 text-[12px] text-text-secondary">Name
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary" bind:value={formState.name} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Account Slug
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono disabled:opacity-60" bind:value={formState.accountSlug} disabled={formMode === 'edit'} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Priority
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" bind:value={formState.priority} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Wallet Address
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" bind:value={formState.walletAddress} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Funder Address
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" bind:value={formState.funderAddress} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Signature Type
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" bind:value={formState.signatureType} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Credential Status
                <select class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary" bind:value={formState.credentialStatus}>
                  <option value="unknown">unknown</option>
                  <option value="valid">valid</option>
                  <option value="invalid">invalid</option>
                  <option value="rotated">rotated</option>
                  <option value="revoked">revoked</option>
                </select>
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Risk Profile
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary" bind:value={formState.riskProfile} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Daily Limit Mode
                <select class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary" bind:value={formState.dailyLimitMode}>
                  <option value="soft">soft</option>
                  <option value="count">count</option>
                  <option value="hard">hard</option>
                </select>
              </label>
              <label class="flex items-center gap-2 border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-[12px] text-text-secondary">
                <input type="checkbox" bind:checked={formState.isActive} />
                <span>Trading Active</span>
              </label>
            </div>
          </section>

          <section class="grid gap-3">
            <div>
              <h3 class="m-0 text-[14px] text-text-primary">Credentials</h3>
              <p class="mt-1 mb-0 text-[12px] text-text-muted">Kosongkan secret/passphrase jika tidak ingin mengubah nilainya.</p>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <label class="grid gap-1 text-[12px] text-text-secondary">API Key
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" bind:value={formState.apiKey} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">API Secret
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" bind:value={formState.apiSecret} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">API Passphrase
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" bind:value={formState.apiPassphrase} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Last Error Code
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" bind:value={formState.lastErrorCode} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Auth Failure Count
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" min="0" bind:value={formState.authFailureCount} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Rate Limit Hit Count
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" min="0" bind:value={formState.rateLimitHitCount} />
              </label>
            </div>
          </section>

          <section class="grid gap-3">
            <div>
              <h3 class="m-0 text-[14px] text-text-primary">Risk Guard</h3>
              <p class="mt-1 mb-0 text-[12px] text-text-muted">Nilai `0` berarti tidak ada limit untuk guard terkait.</p>
            </div>
            <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Exposure USD
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" step="0.01" bind:value={formState.maxExposureUsd} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Order Size
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" step="0.000001" bind:value={formState.maxOrderSize} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Order Size USD
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" step="0.01" bind:value={formState.maxOrderSizeInUsd} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Open Positions
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" min="0" bind:value={formState.maxOpenPositions} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Open Positions Per Market
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" min="0" bind:value={formState.maxOpenPositionsPerMarket} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Cooldown Seconds
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" min="0" bind:value={formState.cooldownSeconds} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Daily Loss Position
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" step="0.01" bind:value={formState.maxDailyLossPosition} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Max Daily Win Position
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="number" step="0.01" bind:value={formState.maxDailyWinPosition} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Last Rotated At
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="datetime-local" bind:value={formState.lastRotatedAt} />
              </label>
              <label class="grid gap-1 text-[12px] text-text-secondary">Cooldown Until
                <input class="border border-border-subtle rounded-soft bg-elevated px-3 py-2 text-text-primary font-mono" type="datetime-local" bind:value={formState.cooldownUntil} />
              </label>
            </div>
          </section>
        </div>
        <div>
          <button class="px-3 py-2 rounded-soft bg-accent-primary border border-accent-primary text-accent-text font-semibold text-[13px] disabled:opacity-60" disabled={isActionLoading(activeFormSlug || 'create', 'edit')} onclick={() => void submitForm()}>
            {formMode === 'create' ? 'Simpan Akun' : 'Update Akun'}
          </button>
        </div>
      </section>
    </div>
  {/if}

  {#if selectedAccount}
    <div class="fixed inset-0 z-[60] bg-[#05060a]/70 grid place-items-center p-4" role="dialog" aria-modal="true">
      <section class="w-full max-w-[980px] border border-border-subtle rounded-soft bg-surface p-5 grid gap-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h2 class="m-0 text-[16px] text-text-primary">Detail Akun: {selectedAccount.account_slug}</h2>
            <p class="mt-1 mb-0 text-[13px] text-text-secondary">Semua informasi limit, guard, credential, dan metadata akun ada di modal ini.</p>
          </div>
          <div class="flex items-center gap-2">
            <StatusBadge label={selectedAccount.credential_status} variant={credentialVariant(selectedAccount.credential_status)} />
            <button class="px-3 py-1.5 rounded-soft bg-elevated border border-border-subtle text-[12px] text-text-secondary hover:text-text-primary" onclick={closeDetail}>Tutup</button>
          </div>
        </div>
        <div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-[13px]">
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Name:</strong> {selectedAccount.name}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Wallet:</strong> {selectedAccount.wallet_address || '-'}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Funder:</strong> {selectedAccount.funder_address || '-'}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Priority:</strong> {selectedAccount.priority}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Risk:</strong> {selectedAccount.risk_profile || '-'}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Signature Type:</strong> {selectedAccount.signature_type || '-'}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Balance:</strong> ${fmtNumber(selectedAccount.last_balance_usd)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Balance Refreshed:</strong> {fmtDate(selectedAccount.last_balance_refreshed_at)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Validated:</strong> {fmtDate(selectedAccount.last_validated_at)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Trading:</strong> {selectedAccount.is_active ? 'enabled' : 'disabled'}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Last Error:</strong> {selectedAccount.last_error_code || '-'}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Last Rotated:</strong> {fmtDate(selectedAccount.last_rotated_at)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Exposure USD:</strong> {fmtNumber(selectedAccount.max_exposure_usd)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Order Size:</strong> {fmtNumber(selectedAccount.max_order_size, 6)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Order Size USD:</strong> {fmtNumber(selectedAccount.max_order_size_in_usd)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Cooldown Seconds:</strong> {selectedAccount.cooldown_seconds}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Cooldown Until:</strong> {fmtDate(selectedAccount.cooldown_until)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Auth Failure Count:</strong> {selectedAccount.auth_failure_count}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Rate Limit Hit Count:</strong> {selectedAccount.rate_limit_hit_count}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Open Positions:</strong> {selectedAccount.max_open_positions}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Open Pos/Market:</strong> {selectedAccount.max_open_positions_per_market}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Daily Limit Mode:</strong> {selectedAccount.daily_limit_mode}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Daily Loss:</strong> {fmtNumber(selectedAccount.max_daily_loss_position)}</div>
          <div class="border border-border-subtle rounded-soft bg-elevated p-3"><strong>Max Daily Win:</strong> {fmtNumber(selectedAccount.max_daily_win_position)}</div>
        </div>
      </section>
    </div>
  {/if}
</main>
