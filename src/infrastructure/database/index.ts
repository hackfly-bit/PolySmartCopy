import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';
import { config } from '../../config/index.js';
import { logger } from '../logging/index.js';
import type {
  ExecutionLog,
  WalletTrade,
  Order,
  Signal,
  Wallet,
  Market,
  MarketToken,
  Position,
  PolymarketAccount,
  PolymarketAccountAuditLog,
  SystemSetting,
} from '../../types/database.js';

class Database {
  private pool: Pool;

  constructor() {
    this.pool = new Pool({
      connectionString: config.DATABASE_URL,
      max: 20,
      idleTimeoutMillis: 30000,
      connectionTimeoutMillis: 2000,
    });

    this.pool.on('error', (err) => {
      logger.error('Unexpected database pool error', { error: err });
    });
  }

  async query<T extends QueryResultRow = any>(text: string, params?: any[]): Promise<QueryResult<T>> {
    const start = Date.now();
    try {
      const result = await this.pool.query<T>(text, params);
      const duration = Date.now() - start;
      logger.debug('Executed query', { text, duration, rows: result.rowCount });
      return result;
    } catch (error) {
      logger.error('Database query error', { text, error });
      throw error;
    }
  }

  async getClient(): Promise<PoolClient> {
    return this.pool.connect();
  }

  async ping(): Promise<boolean> {
    const result = await this.query<{ ok: number }>('SELECT 1 as ok');
    return result.rows.length > 0 && result.rows[0].ok === 1;
  }

  async transaction<T>(callback: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await callback(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close(): Promise<void> {
    await this.pool.end();
    logger.info('Database pool closed');
  }

  async createExecutionLog(
    stage: string,
    marketId: string | null,
    walletAddress: string | null,
    action: string | null,
    status: string,
    message: string | null,
    context: Record<string, any> | null,
    tradeExecuted: boolean | null = null
  ): Promise<ExecutionLog> {
    const result = await this.query<ExecutionLog>(
      `INSERT INTO execution_logs (stage, market_id, wallet_address, action, status, message, context, occurred_at, trade_executed, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), $8, NOW(), NOW())
       RETURNING *`,
      [stage, marketId, walletAddress, action, status, message, JSON.stringify(context), tradeExecuted]
    );
    return result.rows[0];
  }

  async createWalletTrade(
    walletId: number,
    marketId: string,
    side: string,
    price: number,
    size: number,
    conditionId?: string,
    tokenId?: string
  ): Promise<WalletTrade> {
    const result = await this.query<WalletTrade>(
      `INSERT INTO wallet_trades (wallet_id, market_id, side, price, size, traded_at, condition_id, token_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, NOW(), $6, $7, NOW(), NOW())
       RETURNING *`,
      [walletId, marketId, side, price, size, conditionId || null, tokenId || null]
    );
    return result.rows[0];
  }

  async createOrder(
    marketId: number | null,
    conditionId: string | null,
    tokenId: string | null,
    side: string,
    orderType: string,
    price: number,
    size: number,
    filledSize: number,
    status: string,
    polymarketAccountId: number | null,
    idempotencyKey?: string,
    rawRequest?: Record<string, any>
  ): Promise<Order> {
    const result = await this.query<Order>(
      `INSERT INTO orders (market_id, condition_id, token_id, side, order_type, price, size, filled_size, status,
       polymarket_account_id, idempotency_key, raw_request, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, NOW(), NOW())
       ON CONFLICT (idempotency_key) DO UPDATE SET status = EXCLUDED.status, updated_at = NOW()
       RETURNING *`,
      [marketId, conditionId, tokenId, side, orderType, price, size, filledSize, status,
       polymarketAccountId, idempotencyKey || null, rawRequest ? JSON.stringify(rawRequest) : null]
    );
    return result.rows[0];
  }

  async updateOrderStatus(orderId: number, status: string, filledSize?: number, rawResponse?: Record<string, any>): Promise<Order | null> {
    const result = await this.query<Order>(
      `UPDATE orders SET status = $2, filled_size = COALESCE($3, filled_size),
       raw_response = COALESCE($4, raw_response), updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [orderId, status, filledSize, rawResponse ? JSON.stringify(rawResponse) : null]
    );
    return result.rows[0] || null;
  }

  async attachPolymarketOrderId(orderId: number, polymarketOrderId: string): Promise<Order | null> {
    const result = await this.query<Order>(
      `UPDATE orders
       SET polymarket_order_id = $2, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [orderId, polymarketOrderId]
    );
    return result.rows[0] || null;
  }

  async createSignal(
    marketId: string,
    direction: number,
    strength: number,
    walletId: number,
    conditionId?: string,
    tokenId?: string
  ): Promise<Signal> {
    const result = await this.query<Signal>(
      `INSERT INTO signals (market_id, direction, strength, wallet_id, condition_id, token_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       RETURNING *`,
      [marketId, direction, strength, walletId, conditionId || null, tokenId || null]
    );
    return result.rows[0];
  }

  async getWalletByAddress(address: string): Promise<Wallet | null> {
    const result = await this.query<Wallet>(
      'SELECT * FROM wallets WHERE address = $1',
      [address]
    );
    return result.rows[0] || null;
  }

  async getWalletById(id: number): Promise<Wallet | null> {
    const result = await this.query<Wallet>(
      'SELECT * FROM wallets WHERE id = $1',
      [id]
    );
    return result.rows[0] || null;
  }

  async listWallets(): Promise<Wallet[]> {
    const result = await this.query<Wallet>(
      'SELECT * FROM wallets ORDER BY created_at DESC NULLS LAST, id DESC'
    );
    return result.rows;
  }

  async createWallet(input: {
    address: string;
    name: string;
    weight?: number;
    win_rate?: number;
    roi?: number;
    pnl?: number;
    last_active?: Date | null;
  }): Promise<Wallet> {
    const result = await this.query<Wallet>(
      `INSERT INTO wallets
       (address, name, weight, win_rate, roi, pnl, last_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, NOW(), NOW())
       RETURNING *`,
      [
        input.address,
        input.name,
        input.weight ?? 1,
        input.win_rate ?? 0,
        input.roi ?? 0,
        input.pnl ?? 0,
        input.last_active ?? null,
      ]
    );
    return result.rows[0];
  }

  async updateWalletById(
    id: number,
    patch: Partial<{
      address: string;
      name: string;
      weight: number;
      win_rate: number;
      roi: number;
      pnl: number;
      last_active: Date | null;
    }>
  ): Promise<Wallet | null> {
    const updates: string[] = [];
    const values: Array<string | number | Date | null> = [];

    const assign = <T extends string | number | Date | null>(column: string, value: T): void => {
      values.push(value);
      updates.push(`${column} = $${values.length}`);
    };

    if (patch.address !== undefined) assign('address', patch.address);
    if (patch.name !== undefined) assign('name', patch.name);
    if (patch.weight !== undefined) assign('weight', patch.weight);
    if (patch.win_rate !== undefined) assign('win_rate', patch.win_rate);
    if (patch.roi !== undefined) assign('roi', patch.roi);
    if (patch.pnl !== undefined) assign('pnl', patch.pnl);
    if (patch.last_active !== undefined) assign('last_active', patch.last_active);

    if (updates.length === 0) {
      return this.getWalletById(id);
    }

    updates.push('updated_at = NOW()');
    values.push(id);
    const result = await this.query<Wallet>(
      `UPDATE wallets
       SET ${updates.join(', ')}
       WHERE id = $${values.length}
       RETURNING *`,
      values
    );
    return result.rows[0] || null;
  }

  async deleteWalletById(id: number): Promise<boolean> {
    const result = await this.query<{ id: number }>(
      `DELETE FROM wallets
       WHERE id = $1
       RETURNING id`,
      [id]
    );
    return (result.rowCount || 0) > 0;
  }

  async getActivePolymarketAccounts(): Promise<PolymarketAccount[]> {
    const result = await this.query<PolymarketAccount>(
      'SELECT * FROM polymarket_accounts WHERE is_active = true ORDER BY priority ASC'
    );
    return result.rows;
  }

  async getPolymarketAccountRiskSnapshot(accountId: number, conditionId?: string): Promise<{
    open_positions_total: number;
    open_positions_for_market: number;
    open_exposure_usd: number;
    daily_closed_pnl_usd: number;
  }> {
    const result = await this.query<{
      open_positions_total: number;
      open_positions_for_market: number;
      open_exposure_usd: string;
      daily_closed_pnl_usd: string;
    }>(
      `SELECT
         COALESCE(COUNT(*) FILTER (WHERE p.status = 'open'), 0)::int AS open_positions_total,
         COALESCE(
           COUNT(*) FILTER (
             WHERE p.status = 'open'
               AND ($2::text IS NOT NULL AND p.condition_id = $2)
           ),
           0
         )::int AS open_positions_for_market,
         COALESCE(SUM((p.entry_price * p.size)) FILTER (WHERE p.status = 'open'), 0)::text AS open_exposure_usd,
         COALESCE(SUM(p.closed_pnl_usd) FILTER (WHERE p.closed_at >= date_trunc('day', NOW())), 0)::text AS daily_closed_pnl_usd
       FROM positions p
       INNER JOIN orders o ON o.id = p.order_id
       WHERE o.polymarket_account_id = $1`,
      [accountId, conditionId || null]
    );

    const row = result.rows[0];
    return {
      open_positions_total: Number(row?.open_positions_total || 0),
      open_positions_for_market: Number(row?.open_positions_for_market || 0),
      open_exposure_usd: Number.parseFloat(row?.open_exposure_usd || '0') || 0,
      daily_closed_pnl_usd: Number.parseFloat(row?.daily_closed_pnl_usd || '0') || 0,
    };
  }

  async listPolymarketAccounts(): Promise<PolymarketAccount[]> {
    const result = await this.query<PolymarketAccount>(
      'SELECT * FROM polymarket_accounts ORDER BY priority ASC, id ASC'
    );
    return result.rows;
  }

  async getPolymarketAccountBySlug(accountSlug: string): Promise<PolymarketAccount | null> {
    const result = await this.query<PolymarketAccount>(
      'SELECT * FROM polymarket_accounts WHERE account_slug = $1 LIMIT 1',
      [accountSlug]
    );
    return result.rows[0] || null;
  }

  async getPolymarketAccountById(id: number): Promise<PolymarketAccount | null> {
    const result = await this.query<PolymarketAccount>(
      'SELECT * FROM polymarket_accounts WHERE id = $1 LIMIT 1',
      [id]
    );
    return result.rows[0] || null;
  }

  async createPolymarketAccount(input: {
    name: string;
    account_slug: string;
    wallet_address?: string | null;
    funder_address?: string | null;
    signature_type?: number;
    api_key?: string | null;
    api_secret?: string | null;
    api_passphrase?: string | null;
    priority?: number;
    credential_status?: string;
    is_active?: boolean;
    risk_profile?: string;
    max_exposure_usd?: number;
    max_order_size?: number;
    cooldown_seconds?: number;
    last_rotated_at?: Date | null;
    cooldown_until?: Date | null;
    auth_failure_count?: number;
    rate_limit_hit_count?: number;
    max_open_positions?: number;
    max_open_positions_per_market?: number;
    max_order_size_in_usd?: number;
    daily_limit_mode?: string;
    max_daily_loss_position?: number;
    max_daily_win_position?: number;
  }): Promise<PolymarketAccount> {
    const result = await this.query<PolymarketAccount>(
      `INSERT INTO polymarket_accounts
       (name, account_slug, wallet_address, funder_address, signature_type, api_key, api_secret, api_passphrase,
        credential_status, is_active, priority, risk_profile, cooldown_seconds, auth_failure_count, rate_limit_hit_count,
        max_open_positions, max_open_positions_per_market, max_order_size_in_usd, daily_limit_mode,
        max_daily_loss_position, max_daily_win_position, max_exposure_usd, max_order_size, last_rotated_at,
        cooldown_until, last_balance_usd, created_at, updated_at)
       VALUES
       ($1, $2, $3, $4, $5, $6, $7, $8,
        $9, $10, $11, $12, $13, $14, $15,
        $16, $17, $18, $19,
        $20, $21, $22, $23, 0, NOW(), NOW())
       RETURNING *`,
      [
        input.name,
        input.account_slug,
        input.wallet_address || null,
        input.funder_address || null,
        input.signature_type ?? 1,
        input.api_key || null,
        input.api_secret || null,
        input.api_passphrase || null,
        input.credential_status ?? 'unknown',
        input.is_active ?? false,
        input.priority ?? 100,
        input.risk_profile ?? 'balanced',
        input.cooldown_seconds ?? 0,
        input.auth_failure_count ?? 0,
        input.rate_limit_hit_count ?? 0,
        input.max_open_positions ?? 50,
        input.max_open_positions_per_market ?? 10,
        input.max_order_size_in_usd ?? 1000,
        input.daily_limit_mode ?? 'soft',
        input.max_daily_loss_position ?? 500,
        input.max_daily_win_position ?? 500,
        input.max_exposure_usd ?? 0,
        input.max_order_size ?? 0,
        input.last_rotated_at ?? null,
        input.cooldown_until ?? null,
      ]
    );
    return result.rows[0];
  }

  async updatePolymarketAccountBySlug(
    accountSlug: string,
    patch: Partial<{
      name: string;
      wallet_address: string | null;
      funder_address: string | null;
      signature_type: number;
      api_key: string | null;
      api_secret: string | null;
      api_passphrase: string | null;
      priority: number;
      credential_status: string;
      is_active: boolean;
      risk_profile: string;
      max_exposure_usd: number;
      max_order_size: number;
      cooldown_seconds: number;
      cooldown_until: Date | null;
      auth_failure_count: number;
      rate_limit_hit_count: number;
      max_open_positions: number;
      max_open_positions_per_market: number;
      max_order_size_in_usd: number;
      daily_limit_mode: string;
      max_daily_loss_position: number;
      max_daily_win_position: number;
      last_error_code: string | null;
      last_validated_at: Date | null;
      last_rotated_at: Date | null;
      last_balance_usd: number;
      last_balance_refreshed_at: Date | null;
    }>
  ): Promise<PolymarketAccount | null> {
    const updates: string[] = [];
    const values: Array<string | number | boolean | Date | null> = [];

    const assign = <T extends string | number | boolean | Date | null>(column: string, value: T): void => {
      values.push(value);
      updates.push(`${column} = $${values.length}`);
    };

    if (patch.name !== undefined) assign('name', patch.name);
    if (patch.wallet_address !== undefined) assign('wallet_address', patch.wallet_address);
    if (patch.funder_address !== undefined) assign('funder_address', patch.funder_address);
    if (patch.signature_type !== undefined) assign('signature_type', patch.signature_type);
    if (patch.api_key !== undefined) assign('api_key', patch.api_key);
    if (patch.api_secret !== undefined) assign('api_secret', patch.api_secret);
    if (patch.api_passphrase !== undefined) assign('api_passphrase', patch.api_passphrase);
    if (patch.priority !== undefined) assign('priority', patch.priority);
    if (patch.credential_status !== undefined) assign('credential_status', patch.credential_status);
    if (patch.is_active !== undefined) assign('is_active', patch.is_active);
    if (patch.risk_profile !== undefined) assign('risk_profile', patch.risk_profile);
    if (patch.max_exposure_usd !== undefined) assign('max_exposure_usd', patch.max_exposure_usd);
    if (patch.max_order_size !== undefined) assign('max_order_size', patch.max_order_size);
    if (patch.cooldown_seconds !== undefined) assign('cooldown_seconds', patch.cooldown_seconds);
    if (patch.cooldown_until !== undefined) assign('cooldown_until', patch.cooldown_until);
    if (patch.auth_failure_count !== undefined) assign('auth_failure_count', patch.auth_failure_count);
    if (patch.rate_limit_hit_count !== undefined) assign('rate_limit_hit_count', patch.rate_limit_hit_count);
    if (patch.max_open_positions !== undefined) assign('max_open_positions', patch.max_open_positions);
    if (patch.max_open_positions_per_market !== undefined) assign('max_open_positions_per_market', patch.max_open_positions_per_market);
    if (patch.max_order_size_in_usd !== undefined) assign('max_order_size_in_usd', patch.max_order_size_in_usd);
    if (patch.daily_limit_mode !== undefined) assign('daily_limit_mode', patch.daily_limit_mode);
    if (patch.max_daily_loss_position !== undefined) assign('max_daily_loss_position', patch.max_daily_loss_position);
    if (patch.max_daily_win_position !== undefined) assign('max_daily_win_position', patch.max_daily_win_position);
    if (patch.last_error_code !== undefined) assign('last_error_code', patch.last_error_code);
    if (patch.last_validated_at !== undefined) assign('last_validated_at', patch.last_validated_at);
    if (patch.last_rotated_at !== undefined) assign('last_rotated_at', patch.last_rotated_at);
    if (patch.last_balance_usd !== undefined) assign('last_balance_usd', patch.last_balance_usd);
    if (patch.last_balance_refreshed_at !== undefined) assign('last_balance_refreshed_at', patch.last_balance_refreshed_at);

    if (updates.length === 0) {
      return this.getPolymarketAccountBySlug(accountSlug);
    }

    updates.push('updated_at = NOW()');
    values.push(accountSlug);

    const result = await this.query<PolymarketAccount>(
      `UPDATE polymarket_accounts
       SET ${updates.join(', ')}
       WHERE account_slug = $${values.length}
       RETURNING *`,
      values
    );
    return result.rows[0] || null;
  }

  async deletePolymarketAccountBySlug(accountSlug: string): Promise<boolean> {
    const result = await this.query<{ id: number }>(
      `DELETE FROM polymarket_accounts
       WHERE account_slug = $1
       RETURNING id`,
      [accountSlug]
    );
    return (result.rowCount || 0) > 0;
  }

  async writePolymarketAccountAuditLog(input: {
    polymarket_account_id: number;
    action: string;
    status: string;
    actor: string;
    message: string;
    context?: Record<string, any> | null;
  }): Promise<PolymarketAccountAuditLog> {
    const result = await this.query<PolymarketAccountAuditLog>(
      `INSERT INTO polymarket_account_audit_logs
       (polymarket_account_id, action, status, actor, message, context, occurred_at, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW(), NOW())
       RETURNING *`,
      [
        input.polymarket_account_id,
        input.action,
        input.status,
        input.actor,
        input.message,
        input.context ? JSON.stringify(input.context) : null,
      ]
    );
    return result.rows[0];
  }

  async setActivePolymarketAccount(accountSlug: string): Promise<PolymarketAccount | null> {
    return this.transaction(async (client) => {
      await client.query('UPDATE polymarket_accounts SET is_active = false, updated_at = NOW()');
      const updated = await client.query<PolymarketAccount>(
        `UPDATE polymarket_accounts
         SET is_active = true, updated_at = NOW()
         WHERE account_slug = $1
         RETURNING *`,
        [accountSlug]
      );
      if (updated.rows.length === 0) {
        return null;
      }
      await client.query<SystemSetting>(
        `INSERT INTO system_settings (key, value, is_encrypted, created_at, updated_at)
         VALUES ('active_polymarket_account_slug', $1, false, NOW(), NOW())
         ON CONFLICT (key)
         DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
        [accountSlug]
      );
      return updated.rows[0];
    });
  }

  async getSystemSetting(key: string): Promise<SystemSetting | null> {
    const result = await this.query<SystemSetting>(
      'SELECT * FROM system_settings WHERE key = $1 LIMIT 1',
      [key]
    );
    return result.rows[0] || null;
  }

  async getSystemSettings(keys: string[]): Promise<SystemSetting[]> {
    if (keys.length === 0) {
      return [];
    }

    const result = await this.query<SystemSetting>(
      `SELECT *
       FROM system_settings
       WHERE key = ANY($1::text[])
       ORDER BY key ASC`,
      [keys]
    );
    return result.rows;
  }

  async setSystemSetting(key: string, value: string | null, isEncrypted = false): Promise<SystemSetting> {
    const result = await this.query<SystemSetting>(
      `INSERT INTO system_settings (key, value, is_encrypted, created_at, updated_at)
       VALUES ($1, $2, $3, NOW(), NOW())
       ON CONFLICT (key)
       DO UPDATE SET value = EXCLUDED.value, is_encrypted = EXCLUDED.is_encrypted, updated_at = NOW()
       RETURNING *`,
      [key, value, isEncrypted]
    );
    return result.rows[0];
  }

  async deleteSystemSetting(key: string): Promise<boolean> {
    const result = await this.query(
      'DELETE FROM system_settings WHERE key = $1',
      [key]
    );
    return (result.rowCount || 0) > 0;
  }

  async getMarketByConditionId(conditionId: string): Promise<Market | null> {
    const result = await this.query<Market>(
      'SELECT * FROM markets WHERE condition_id = $1',
      [conditionId]
    );
    return result.rows[0] || null;
  }

  async ensureObservedMarket(input: {
    conditionId: string;
    slug?: string | null;
    title?: string | null;
    question?: string | null;
    description?: string | null;
    category?: string | null;
    active?: boolean | null;
    closed?: boolean | null;
    minimumTickSize?: number | null;
    negRisk?: boolean | null;
    rawPayload?: Record<string, any> | null;
  }): Promise<Market | null> {
    const result = await this.query<Market>(
      `INSERT INTO markets (
         condition_id, slug, title, question, description, category,
         active, closed, minimum_tick_size, neg_risk, raw_payload, last_synced_at, created_at, updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, COALESCE($7, true), COALESCE($8, false), $9, COALESCE($10, false), $11, NOW(), NOW(), NOW())
       ON CONFLICT (condition_id)
       DO UPDATE SET
         slug = COALESCE(EXCLUDED.slug, markets.slug),
         title = COALESCE(EXCLUDED.title, markets.title),
         question = COALESCE(EXCLUDED.question, markets.question),
         description = COALESCE(EXCLUDED.description, markets.description),
         category = COALESCE(EXCLUDED.category, markets.category),
         active = COALESCE(EXCLUDED.active, markets.active),
         closed = COALESCE(EXCLUDED.closed, markets.closed),
         minimum_tick_size = COALESCE(EXCLUDED.minimum_tick_size, markets.minimum_tick_size),
         neg_risk = COALESCE(EXCLUDED.neg_risk, markets.neg_risk),
         raw_payload = COALESCE(EXCLUDED.raw_payload, markets.raw_payload),
         last_synced_at = NOW(),
         updated_at = NOW()
       RETURNING *`,
      [
        input.conditionId,
        input.slug || null,
        input.title || null,
        input.question || null,
        input.description || null,
        input.category || null,
        input.active ?? null,
        input.closed ?? null,
        input.minimumTickSize ?? null,
        input.negRisk ?? null,
        input.rawPayload ? JSON.stringify(input.rawPayload) : null,
      ]
    );
    return result.rows[0] || null;
  }

  async getMarketTokenByConditionId(conditionId: string, side: 'BUY' | 'SELL'): Promise<MarketToken | null> {
    const isYes = side === 'BUY';
    const result = await this.query<MarketToken>(
      `SELECT mt.*
       FROM market_tokens mt
       INNER JOIN markets m ON m.id = mt.market_id
       WHERE m.condition_id = $1
         AND mt.is_yes = $2
       ORDER BY mt.id ASC
       LIMIT 1`,
      [conditionId, isYes]
    );
    return result.rows[0] || null;
  }

  async getMarketTokenByTokenId(tokenId: string): Promise<MarketToken | null> {
    const result = await this.query<MarketToken>(
      `SELECT *
       FROM market_tokens
       WHERE token_id = $1
       ORDER BY id ASC
       LIMIT $2`,
      [tokenId, 1]
    );
    return result.rows[0] || null;
  }

  async ensureObservedMarketToken(
    conditionId: string,
    tokenId: string,
    side: 'BUY' | 'SELL',
    rawPayload?: Record<string, any> | null,
    outcome?: string | null
  ): Promise<MarketToken | null> {
    const rawOutcome = (outcome || '').trim();
    const normalizedOutcome = rawOutcome.toLowerCase();
    const safeOutcome = rawOutcome ? rawOutcome.slice(0, 20) : null;
    let inferredIsYes = side === 'BUY';
    if (normalizedOutcome === 'yes' || normalizedOutcome === 'long' || normalizedOutcome === 'buy') {
      inferredIsYes = true;
    } else if (normalizedOutcome === 'no' || normalizedOutcome === 'short' || normalizedOutcome === 'sell') {
      inferredIsYes = false;
    }

    const inserted = await this.query<MarketToken>(
      `INSERT INTO market_tokens (market_id, token_id, outcome, is_yes, raw_payload, created_at, updated_at)
       SELECT m.id, $2::varchar(255), $5::varchar(20), $3::boolean, $4::json, NOW(), NOW()
       FROM markets m
       WHERE m.condition_id = $1::varchar
         AND NOT EXISTS (
           SELECT 1
           FROM market_tokens mt
           WHERE mt.token_id = $2::varchar(255)
         )
       RETURNING *`,
      [
        conditionId,
        tokenId,
        inferredIsYes,
        rawPayload ? JSON.stringify(rawPayload) : JSON.stringify({ source: 'worker-observed-token' }),
        safeOutcome,
      ]
    );

    if (inserted.rows[0]) {
      return inserted.rows[0];
    }

    return this.getMarketTokenByTokenId(tokenId);
  }

  async getMarketById(id: number): Promise<Market | null> {
    const result = await this.query<Market>(
      'SELECT * FROM markets WHERE id = $1',
      [id]
    );
    return result.rows[0] || null;
  }

  async getOrdersByStatus(status: string, limit = 100): Promise<Order[]> {
    const result = await this.query<Order>(
      'SELECT * FROM orders WHERE status = $1 ORDER BY created_at DESC LIMIT $2',
      [status, limit]
    );
    return result.rows;
  }

  async getSyncableOrders(limit = 100): Promise<Order[]> {
    const result = await this.query<Order>(
      `SELECT *
       FROM orders
       WHERE status IN ('pending', 'open')
         AND polymarket_order_id IS NOT NULL
       ORDER BY created_at DESC
       LIMIT $1`,
      [limit]
    );
    return result.rows;
  }

  async getExecutionLogsByMarketId(marketId: string, limit = 50): Promise<ExecutionLog[]> {
    const result = await this.query<ExecutionLog>(
      'SELECT * FROM execution_logs WHERE market_id = $1 ORDER BY created_at DESC LIMIT $2',
      [marketId, limit]
    );
    return result.rows;
  }

  async getWalletTradesByWalletId(walletId: number, limit = 100): Promise<WalletTrade[]> {
    const result = await this.query<WalletTrade>(
      'SELECT * FROM wallet_trades WHERE wallet_id = $1 ORDER BY traded_at DESC LIMIT $2',
      [walletId, limit]
    );
    return result.rows;
  }

  async getRecentSignals(limit = 50): Promise<Signal[]> {
    const result = await this.query<Signal>(
      'SELECT * FROM signals ORDER BY created_at DESC LIMIT $1',
      [limit]
    );
    return result.rows;
  }

  async getPositionByOrderId(orderId: number): Promise<Position | null> {
    const result = await this.query<Position>(
      'SELECT * FROM positions WHERE order_id = $1 LIMIT 1',
      [orderId]
    );
    return result.rows[0] || null;
  }

  async upsertPositionFromOrder(input: {
    orderId: number;
    marketId: string;
    side: string;
    entryPrice: number;
    size: number;
    status: string;
    marketRefId?: number | null;
    conditionId?: string | null;
    tokenId?: string | null;
    exitReason?: string | null;
    closedPnlUsd?: number | null;
    outcome?: string | null;
  }): Promise<Position> {
    const existing = await this.getPositionByOrderId(input.orderId);
    const isClosed = input.status === 'closed' || input.status === 'cancelled';

    if (existing) {
      const result = await this.query<Position>(
        `UPDATE positions
         SET market_id = $2,
             side = $3,
             entry_price = $4,
             size = $5,
             status = $6,
             market_ref_id = $7,
             condition_id = $8,
             token_id = $9,
             closed_at = CASE WHEN $10 THEN NOW() ELSE closed_at END,
             exit_reason = $11,
             closed_pnl_usd = $12,
             outcome = $13,
             updated_at = NOW()
         WHERE order_id = $1
         RETURNING *`,
        [
          input.orderId,
          input.marketId,
          input.side,
          input.entryPrice,
          input.size,
          input.status,
          input.marketRefId || null,
          input.conditionId || null,
          input.tokenId || null,
          isClosed,
          input.exitReason || null,
          input.closedPnlUsd || null,
          input.outcome || null,
        ]
      );
      return result.rows[0];
    }

    const inserted = await this.query<Position>(
      `INSERT INTO positions
       (market_id, side, entry_price, size, status, market_ref_id, condition_id, token_id, order_id,
        closed_at, exit_reason, closed_pnl_usd, outcome, created_at, updated_at)
       VALUES
       ($1, $2, $3, $4, $5, $6, $7, $8, $9,
        CASE WHEN $10 THEN NOW() ELSE NULL END, $11, $12, $13, NOW(), NOW())
       RETURNING *`,
      [
        input.marketId,
        input.side,
        input.entryPrice,
        input.size,
        input.status,
        input.marketRefId || null,
        input.conditionId || null,
        input.tokenId || null,
        input.orderId,
        isClosed,
        input.exitReason || null,
        input.closedPnlUsd || null,
        input.outcome || null,
      ]
    );
    return inserted.rows[0];
  }
}

export const db = new Database();
