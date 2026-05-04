import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../../infrastructure/database/index.js';
import { syncMarketCatalog } from '../../../infrastructure/polymarket/market-catalog-sync.js';

const ACTIVE_POSITION_STATUSES = ['open', 'pending'] as const;
const CLOSED_POSITION_STATUSES = ['closed', 'cancelled', 'filled'] as const;

const marketsQuerySchema = z.object({
  activeOnly: z
    .union([z.literal('true'), z.literal('false')])
    .optional()
    .transform((value) => value !== 'false'),
  category: z.string().min(1).optional(),
  market: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(200).default(100),
});

const marketParamsSchema = z.object({
  conditionId: z.string().min(1),
});

const marketWalletsQuerySchema = z.object({
  limit: z.coerce.number().int().positive().max(200).default(100),
});

const marketSyncBodySchema = z.object({
  conditionId: z.string().min(1).optional(),
});

interface MarketSummaryItem {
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
  lastSyncedAt: Date | null;
  wallets: MarketWalletTraderItem[];
}

interface MarketWalletTraderItem {
  walletId: number;
  walletName: string;
  walletAddress: string;
  tradeCount: number;
  totalVolume: number;
  lastTradedAt: Date | null;
  buyCount: number;
  sellCount: number;
}

interface MarketWalletTraderRow {
  conditionId: string;
  walletId: number;
  walletName: string | null;
  walletAddress: string | null;
  tradeCount: number;
  totalVolume: number;
  lastTradedAt: Date | null;
  buyCount: number;
  sellCount: number;
}

interface MarketsSummary {
  total: number;
  active: number;
  withPositions: number;
  withTrades: number;
  totalVolume: number;
}

const GET_MARKETS_SUMMARY_SQL = `SELECT
   m.id,
   m.condition_id AS "conditionId",
   m.slug,
   m.title,
   m.question,
   m.category,
   m.active,
   m.closed,
   COALESCE(mt.token_count, 0) AS "tokenCount",
   COALESCE(pos.active_positions, 0) AS "activePositions",
   COALESCE(pos.closed_positions, 0) AS "closedPositions",
   COALESCE(wt.trade_count, 0) AS "tradeCount",
   COALESCE(wt.total_volume, 0) AS "totalVolume",
   COALESCE(sig.signal_count, 0) AS "signalCount",
   COALESCE(sig.avg_signal_strength, 0) AS "avgSignalStrength",
   m.last_synced_at AS "lastSyncedAt"
 FROM markets m
 LEFT JOIN (
   SELECT market_id, COUNT(*)::int AS token_count
   FROM market_tokens
   GROUP BY market_id
 ) mt ON mt.market_id = m.id
 LEFT JOIN (
   SELECT
     COALESCE(condition_id, market_id) AS market_key,
     COUNT(*) FILTER (WHERE status = ANY($5::text[]))::int AS active_positions,
     COUNT(*) FILTER (WHERE status = ANY($6::text[]))::int AS closed_positions
   FROM positions
   GROUP BY COALESCE(condition_id, market_id)
 ) pos ON pos.market_key = m.condition_id
 LEFT JOIN (
   SELECT
     COALESCE(condition_id, market_id) AS market_key,
     COUNT(*)::int AS trade_count,
     COALESCE(SUM(size * price), 0)::float8 AS total_volume
   FROM wallet_trades
   GROUP BY COALESCE(condition_id, market_id)
 ) wt ON wt.market_key = m.condition_id
 LEFT JOIN (
   SELECT
     COALESCE(condition_id, market_id) AS market_key,
     COUNT(*)::int AS signal_count,
     COALESCE(AVG(strength), 0)::float8 AS avg_signal_strength
   FROM signals
   GROUP BY COALESCE(condition_id, market_id)
 ) sig ON sig.market_key = m.condition_id
 WHERE ($1::boolean = false OR m.active = true)
   AND ($2::text IS NULL OR m.category = $2)
   AND ($3::text IS NULL OR m.condition_id = $3 OR m.slug = $3)
   AND (
     m.active = true
     OR COALESCE(pos.active_positions, 0) > 0
     OR COALESCE(wt.trade_count, 0) > 0
     OR COALESCE(sig.signal_count, 0) > 0
   )
 ORDER BY COALESCE(wt.total_volume, 0) DESC, COALESCE(pos.active_positions, 0) DESC, m.id DESC
 LIMIT $4`;

function normalizeMarketSummaryItem(row: MarketSummaryItem): MarketSummaryItem {
  return {
    ...row,
    totalVolume: Number(row.totalVolume || 0),
    avgSignalStrength: Number(row.avgSignalStrength || 0),
    wallets: row.wallets ?? [],
  };
}

async function getWalletTradersByConditionIds(
  conditionIds: string[]
): Promise<Record<string, MarketWalletTraderItem[]>> {
  if (conditionIds.length === 0) {
    return {};
  }

  const result = await db.query<MarketWalletTraderRow>(
    `SELECT
      COALESCE(wt.condition_id, wt.market_id) AS "conditionId",
      w.id AS "walletId",
      w.name AS "walletName",
      w.address AS "walletAddress",
      COUNT(*)::int AS "tradeCount",
      COALESCE(SUM(wt.size * wt.price), 0)::float8 AS "totalVolume",
      MAX(wt.traded_at) AS "lastTradedAt",
      COUNT(*) FILTER (WHERE wt.side = 'BUY')::int AS "buyCount",
      COUNT(*) FILTER (WHERE wt.side = 'SELL')::int AS "sellCount"
    FROM wallet_trades wt
    INNER JOIN wallets w ON w.id = wt.wallet_id
    WHERE COALESCE(wt.condition_id, wt.market_id) = ANY($1::text[])
    GROUP BY COALESCE(wt.condition_id, wt.market_id), w.id, w.name, w.address
    ORDER BY COALESCE(wt.condition_id, wt.market_id), "totalVolume" DESC, "tradeCount" DESC`,
    [conditionIds]
  );

  const grouped: Record<string, MarketWalletTraderItem[]> = {};
  for (const row of result.rows) {
    const item: MarketWalletTraderItem = {
      walletId: row.walletId,
      walletName: row.walletName || `wallet-${row.walletId}`,
      walletAddress: row.walletAddress || '',
      tradeCount: Number(row.tradeCount || 0),
      totalVolume: Number(row.totalVolume || 0),
      lastTradedAt: row.lastTradedAt,
      buyCount: Number(row.buyCount || 0),
      sellCount: Number(row.sellCount || 0),
    };

    if (!grouped[row.conditionId]) {
      grouped[row.conditionId] = [];
    }
    grouped[row.conditionId].push(item);
  }

  return grouped;
}

interface MarketDetailItem {
  id: number;
  conditionId: string;
  slug: string | null;
  title: string | null;
  question: string | null;
  category: string | null;
  active: boolean;
  closed: boolean;
  tokenCount: number;
  lastSyncedAt: Date | null;
}

interface MarketSignalSummaryRow {
  signalCount: number;
  avgSignalStrength: number;
  totalSignalStrength: number;
  buySignals: number;
  sellSignals: number;
  uniqueSignalWallets: number;
  lastSignalAt: Date | null;
}

interface MarketOrderSummaryRow {
  orderCount: number;
  pendingOrders: number;
  openOrders: number;
  filledOrders: number;
  cancelledOrders: number;
  expiredOrders: number;
  totalOrderVolume: number;
  lastOrderAt: Date | null;
}

interface MarketExecutionSummaryRow {
  logCount: number;
  successLogs: number;
  errorLogs: number;
  lastLogAt: Date | null;
}

function buildMarketsSummary(data: MarketSummaryItem[]): MarketsSummary {
  return data.reduce<MarketsSummary>(
    (summary, item) => ({
      total: summary.total + 1,
      active: summary.active + (item.active ? 1 : 0),
      withPositions: summary.withPositions + (item.activePositions > 0 ? 1 : 0),
      withTrades: summary.withTrades + (item.tradeCount > 0 ? 1 : 0),
      totalVolume: summary.totalVolume + Number(item.totalVolume || 0),
    }),
    {
      total: 0,
      active: 0,
      withPositions: 0,
      withTrades: 0,
      totalVolume: 0,
    }
  );
}

async function getMarketOrNull(conditionId: string): Promise<MarketDetailItem | null> {
  const result = await db.query<MarketDetailItem>(
    `SELECT
      m.id,
      m.condition_id AS "conditionId",
      m.slug,
      m.title,
      m.question,
      m.category,
      m.active,
      m.closed,
      COALESCE(mt.token_count, 0) AS "tokenCount",
      m.last_synced_at AS "lastSyncedAt"
    FROM markets m
    LEFT JOIN (
      SELECT market_id, COUNT(*)::int AS token_count
      FROM market_tokens
      GROUP BY market_id
    ) mt ON mt.market_id = m.id
    WHERE m.condition_id = $1 OR m.slug = $1
    ORDER BY m.id DESC
    LIMIT 1`,
    [conditionId]
  );
  return result.rows[0] || null;
}

async function getMarketSignalSummary(conditionId: string): Promise<MarketSignalSummaryRow> {
  const result = await db.query<MarketSignalSummaryRow>(
    `SELECT
      COUNT(*)::int AS "signalCount",
      COALESCE(AVG(strength), 0)::float8 AS "avgSignalStrength",
      COALESCE(SUM(strength), 0)::float8 AS "totalSignalStrength",
      COUNT(*) FILTER (WHERE direction >= 0)::int AS "buySignals",
      COUNT(*) FILTER (WHERE direction < 0)::int AS "sellSignals",
      COUNT(DISTINCT wallet_id)::int AS "uniqueSignalWallets",
      MAX(created_at) AS "lastSignalAt"
    FROM signals
    WHERE COALESCE(condition_id, market_id) = $1`,
    [conditionId]
  );
  return (
    result.rows[0] || {
      signalCount: 0,
      avgSignalStrength: 0,
      totalSignalStrength: 0,
      buySignals: 0,
      sellSignals: 0,
      uniqueSignalWallets: 0,
      lastSignalAt: null,
    }
  );
}

async function getMarketOrderSummary(conditionId: string): Promise<MarketOrderSummaryRow> {
  const result = await db.query<MarketOrderSummaryRow>(
    `SELECT
      COUNT(*)::int AS "orderCount",
      COUNT(*) FILTER (WHERE status = 'pending')::int AS "pendingOrders",
      COUNT(*) FILTER (WHERE status = 'open')::int AS "openOrders",
      COUNT(*) FILTER (WHERE status = 'filled')::int AS "filledOrders",
      COUNT(*) FILTER (WHERE status = 'cancelled')::int AS "cancelledOrders",
      COUNT(*) FILTER (WHERE status = 'expired')::int AS "expiredOrders",
      COALESCE(SUM(size * price), 0)::float8 AS "totalOrderVolume",
      MAX(created_at) AS "lastOrderAt"
    FROM orders
    WHERE condition_id = $1`,
    [conditionId]
  );
  return (
    result.rows[0] || {
      orderCount: 0,
      pendingOrders: 0,
      openOrders: 0,
      filledOrders: 0,
      cancelledOrders: 0,
      expiredOrders: 0,
      totalOrderVolume: 0,
      lastOrderAt: null,
    }
  );
}

async function getMarketExecutionSummary(conditionId: string): Promise<MarketExecutionSummaryRow> {
  const result = await db.query<MarketExecutionSummaryRow>(
    `SELECT
      COUNT(*)::int AS "logCount",
      COUNT(*) FILTER (WHERE status = 'success')::int AS "successLogs",
      COUNT(*) FILTER (WHERE status = 'error')::int AS "errorLogs",
      MAX(occurred_at) AS "lastLogAt"
    FROM execution_logs
    WHERE market_id = $1`,
    [conditionId]
  );
  return (
    result.rows[0] || {
      logCount: 0,
      successLogs: 0,
      errorLogs: 0,
      lastLogAt: null,
    }
  );
}

export async function getMarketsSummary(req: Request, res: Response): Promise<void> {
  const parsed = marketsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }

  const { activeOnly, category, market, limit } = parsed.data;

  const result = await db.query<MarketSummaryItem>(
    GET_MARKETS_SUMMARY_SQL,
    [
      activeOnly,
      category || null,
      market || null,
      limit,
      [...ACTIVE_POSITION_STATUSES],
      [...CLOSED_POSITION_STATUSES],
    ]
  );

  const conditionIds = result.rows.map((row) => row.conditionId);
  const tradersByCondition = await getWalletTradersByConditionIds(conditionIds);

  const data = result.rows.map((row) =>
    normalizeMarketSummaryItem({
      ...row,
      wallets: tradersByCondition[row.conditionId] || [],
    })
  );
  const summary = buildMarketsSummary(data);

  res.json({ data, summary });
}

export async function getMarketDetail(req: Request, res: Response): Promise<void> {
  const parsedParams = marketParamsSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(400).json({ error: 'Invalid market params', details: parsedParams.error.flatten() });
    return;
  }

  const { conditionId } = parsedParams.data;
  const market = await getMarketOrNull(conditionId);
  if (!market) {
    res.status(404).json({ error: 'Market not found' });
    return;
  }

  const [signalSummary, orderSummary, executionSummary, tradersByCondition] = await Promise.all([
    getMarketSignalSummary(market.conditionId),
    getMarketOrderSummary(market.conditionId),
    getMarketExecutionSummary(market.conditionId),
    getWalletTradersByConditionIds([market.conditionId]),
  ]);

  const wallets = tradersByCondition[market.conditionId] || [];
  const marketSummary = {
    ...market,
    totalVolume: wallets.reduce((sum, item) => sum + Number(item.totalVolume || 0), 0),
    tradeCount: wallets.reduce((sum, item) => sum + Number(item.tradeCount || 0), 0),
    activeWalletCount: wallets.length,
  };

  res.json({
    data: {
      market: marketSummary,
      signals: {
        ...signalSummary,
        avgSignalStrength: Number(signalSummary.avgSignalStrength || 0),
        totalSignalStrength: Number(signalSummary.totalSignalStrength || 0),
      },
      orders: {
        ...orderSummary,
        totalOrderVolume: Number(orderSummary.totalOrderVolume || 0),
      },
      executionLogs: executionSummary,
      wallets,
    },
  });
}

export async function getMarketWallets(req: Request, res: Response): Promise<void> {
  const parsedParams = marketParamsSchema.safeParse(req.params);
  if (!parsedParams.success) {
    res.status(400).json({ error: 'Invalid market params', details: parsedParams.error.flatten() });
    return;
  }
  const parsedQuery = marketWalletsQuerySchema.safeParse(req.query);
  if (!parsedQuery.success) {
    res.status(400).json({ error: 'Invalid query', details: parsedQuery.error.flatten() });
    return;
  }

  const { conditionId } = parsedParams.data;
  const { limit } = parsedQuery.data;

  const market = await getMarketOrNull(conditionId);
  if (!market) {
    res.status(404).json({ error: 'Market not found' });
    return;
  }

  const tradersByCondition = await getWalletTradersByConditionIds([market.conditionId]);
  const wallets = (tradersByCondition[market.conditionId] || []).slice(0, limit);

  const summary = {
    totalWallets: wallets.length,
    totalTrades: wallets.reduce((sum, item) => sum + Number(item.tradeCount || 0), 0),
    totalVolume: wallets.reduce((sum, item) => sum + Number(item.totalVolume || 0), 0),
    totalBuys: wallets.reduce((sum, item) => sum + Number(item.buyCount || 0), 0),
    totalSells: wallets.reduce((sum, item) => sum + Number(item.sellCount || 0), 0),
  };

  res.json({
    data: wallets,
    summary,
    market: {
      conditionId: market.conditionId,
      slug: market.slug,
      title: market.title,
      question: market.question,
    },
  });
}

export async function syncMarketsCatalog(req: Request, res: Response): Promise<void> {
  const parsed = marketSyncBodySchema.safeParse(req.body ?? {});
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid sync payload', details: parsed.error.flatten() });
    return;
  }

  const startedAt = Date.now();
  const result = await syncMarketCatalog(parsed.data.conditionId);
  const durationMs = Date.now() - startedAt;

  await db.createExecutionLog(
    'MARKET_CATALOG_SYNCED',
    parsed.data.conditionId || null,
    null,
    'market_sync_manual',
    'success',
    null,
    {
      ...result,
      durationMs,
      triggeredBy: 'internal-api',
      conditionId: parsed.data.conditionId || null,
    },
    null
  );

  res.json({
    success: true,
    ...result,
    durationMs,
  });
}
