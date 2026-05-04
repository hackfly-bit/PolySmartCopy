import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../../infrastructure/database/index.js';

const shadowAuditQuerySchema = z.object({
  marketId: z.string().min(1).optional(),
  minutes: z.coerce.number().int().positive().max(1440).default(60),
  recentLimit: z.coerce.number().int().positive().max(100).default(20),
});

const shadowAuditSnapshotBodySchema = z.object({
  marketId: z.string().min(1).optional(),
  minutes: z.number().int().positive().max(1440).default(60),
  recentLimit: z.number().int().positive().max(100).default(20),
  label: z.string().min(1).max(100).optional(),
  note: z.string().min(1).max(1000).optional(),
});

const shadowAuditSnapshotListQuerySchema = z.object({
  marketId: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(100).default(20),
});

interface WalletTradeAuditSummaryRow {
  total: string;
  buy_count: string;
  sell_count: string;
  total_size: string;
  gross_notional: string;
}

interface SignalAuditSummaryRow {
  total: string;
  positive_count: string;
  negative_count: string;
  average_strength: string | null;
}

interface OrderAuditSummaryRow {
  total: string;
  pending_count: string;
  open_count: string;
  filled_count: string;
  cancelled_count: string;
  expired_count: string;
  total_size: string;
  total_filled_size: string;
}

interface ExecutionLogAuditSummaryRow {
  total: string;
  success_count: string;
  error_count: string;
}

interface StageBreakdownRow {
  stage: string;
  count: string;
}

interface MarketBreakdownRow {
  market_id: string | null;
  log_count: string;
  wallet_trade_count: string;
  signal_count: string;
  order_count: string;
}

interface RecentExecutionLogRow {
  id: number;
  stage: string;
  market_id: string | null;
  action: string | null;
  status: string;
  message: string | null;
  context: Record<string, unknown> | null;
  occurred_at: Date | null;
}

interface ShadowAuditSnapshotRow {
  id: number;
  market_id: string | null;
  status: string;
  message: string | null;
  context: Record<string, unknown> | null;
  occurred_at: Date | null;
}

function toNumber(value: string | null | undefined): number {
  return Number(value || 0);
}

function getActor(req: Request): string {
  return req.header('x-actor') || 'system';
}

export async function buildShadowAudit(params: {
  marketId?: string;
  minutes: number;
  recentLimit: number;
}): Promise<{
  window: {
    minutes: number;
    marketId: string | null;
    recentLimit: number;
    comparedEntities: string[];
  };
  summary: {
    walletTrades: {
      total: number;
      buyCount: number;
      sellCount: number;
      totalSize: number;
      grossNotional: number;
    };
    signals: {
      total: number;
      positiveCount: number;
      negativeCount: number;
      averageStrength: number;
    };
    orders: {
      total: number;
      pendingCount: number;
      openCount: number;
      filledCount: number;
      cancelledCount: number;
      expiredCount: number;
      totalSize: number;
      totalFilledSize: number;
    };
    executionLogs: {
      total: number;
      successCount: number;
      errorCount: number;
    };
  };
  stageBreakdown: Array<{ stage: string; count: number }>;
  marketBreakdown: Array<{
    marketId: string | null;
    logCount: number;
    walletTradeCount: number;
    signalCount: number;
    orderCount: number;
  }>;
  recentExecutionLogs: RecentExecutionLogRow[];
}> {
  const { marketId, minutes, recentLimit } = params;
  const [walletTrades, signals, orders, executionLogs, stageBreakdown, marketBreakdown, recentLogs] = await Promise.all([
    db.query<WalletTradeAuditSummaryRow>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE side = 'BUY')::text AS buy_count,
         COUNT(*) FILTER (WHERE side = 'SELL')::text AS sell_count,
         COALESCE(SUM(size), 0)::text AS total_size,
         COALESCE(SUM(price * size), 0)::text AS gross_notional
       FROM wallet_trades
       WHERE traded_at >= NOW() - ($1::int * INTERVAL '1 minute')
         AND ($2::text IS NULL OR market_id = $2)`,
      [minutes, marketId || null]
    ),
    db.query<SignalAuditSummaryRow>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE direction > 0)::text AS positive_count,
         COUNT(*) FILTER (WHERE direction < 0)::text AS negative_count,
         AVG(strength)::text AS average_strength
       FROM signals
       WHERE created_at >= NOW() - ($1::int * INTERVAL '1 minute')
         AND ($2::text IS NULL OR market_id = $2)`,
      [minutes, marketId || null]
    ),
    db.query<OrderAuditSummaryRow>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE status = 'pending')::text AS pending_count,
         COUNT(*) FILTER (WHERE status = 'open')::text AS open_count,
         COUNT(*) FILTER (WHERE status = 'filled')::text AS filled_count,
         COUNT(*) FILTER (WHERE status = 'cancelled')::text AS cancelled_count,
         COUNT(*) FILTER (WHERE status = 'expired')::text AS expired_count,
         COALESCE(SUM(size), 0)::text AS total_size,
         COALESCE(SUM(filled_size), 0)::text AS total_filled_size
       FROM orders
       WHERE created_at >= NOW() - ($1::int * INTERVAL '1 minute')
         AND ($2::text IS NULL OR condition_id = $2)`,
      [minutes, marketId || null]
    ),
    db.query<ExecutionLogAuditSummaryRow>(
      `SELECT
         COUNT(*)::text AS total,
         COUNT(*) FILTER (WHERE status = 'success')::text AS success_count,
         COUNT(*) FILTER (WHERE status = 'error')::text AS error_count
       FROM execution_logs
       WHERE occurred_at >= NOW() - ($1::int * INTERVAL '1 minute')
         AND ($2::text IS NULL OR market_id = $2)`,
      [minutes, marketId || null]
    ),
    db.query<StageBreakdownRow>(
      `SELECT stage, COUNT(*)::text AS count
       FROM execution_logs
       WHERE occurred_at >= NOW() - ($1::int * INTERVAL '1 minute')
         AND ($2::text IS NULL OR market_id = $2)
       GROUP BY stage
       ORDER BY COUNT(*) DESC, stage ASC
       LIMIT 30`,
      [minutes, marketId || null]
    ),
    db.query<MarketBreakdownRow>(
      `WITH logs AS (
         SELECT market_id, COUNT(*)::bigint AS log_count
         FROM execution_logs
         WHERE occurred_at >= NOW() - ($1::int * INTERVAL '1 minute')
           AND market_id IS NOT NULL
         GROUP BY market_id
       ),
       trades AS (
         SELECT market_id, COUNT(*)::bigint AS wallet_trade_count
         FROM wallet_trades
         WHERE traded_at >= NOW() - ($1::int * INTERVAL '1 minute')
         GROUP BY market_id
       ),
       signal_counts AS (
         SELECT market_id, COUNT(*)::bigint AS signal_count
         FROM signals
         WHERE created_at >= NOW() - ($1::int * INTERVAL '1 minute')
         GROUP BY market_id
       ),
       order_counts AS (
         SELECT condition_id AS market_id, COUNT(*)::bigint AS order_count
         FROM orders
         WHERE created_at >= NOW() - ($1::int * INTERVAL '1 minute')
           AND condition_id IS NOT NULL
         GROUP BY condition_id
       )
       SELECT
         COALESCE(logs.market_id, trades.market_id, signal_counts.market_id, order_counts.market_id) AS market_id,
         COALESCE(logs.log_count, 0)::text AS log_count,
         COALESCE(trades.wallet_trade_count, 0)::text AS wallet_trade_count,
         COALESCE(signal_counts.signal_count, 0)::text AS signal_count,
         COALESCE(order_counts.order_count, 0)::text AS order_count
       FROM logs
       FULL OUTER JOIN trades ON trades.market_id = logs.market_id
       FULL OUTER JOIN signal_counts
         ON signal_counts.market_id = COALESCE(logs.market_id, trades.market_id)
       FULL OUTER JOIN order_counts
         ON order_counts.market_id = COALESCE(logs.market_id, trades.market_id, signal_counts.market_id)
       WHERE ($2::text IS NULL OR COALESCE(logs.market_id, trades.market_id, signal_counts.market_id, order_counts.market_id) = $2)
       ORDER BY
         (COALESCE(logs.log_count, 0) + COALESCE(trades.wallet_trade_count, 0) + COALESCE(signal_counts.signal_count, 0) + COALESCE(order_counts.order_count, 0)) DESC,
         market_id ASC
       LIMIT 30`,
      [minutes, marketId || null]
    ),
    db.query<RecentExecutionLogRow>(
      `SELECT id, stage, market_id, action, status, message, context, occurred_at
       FROM execution_logs
       WHERE occurred_at >= NOW() - ($1::int * INTERVAL '1 minute')
         AND ($2::text IS NULL OR market_id = $2)
       ORDER BY occurred_at DESC, id DESC
       LIMIT $3`,
      [minutes, marketId || null, recentLimit]
    ),
  ]);

  const walletTradeSummary = walletTrades.rows[0];
  const signalSummary = signals.rows[0];
  const orderSummary = orders.rows[0];
  const executionLogSummary = executionLogs.rows[0];

  return {
    window: {
      minutes,
      marketId: marketId || null,
      recentLimit,
      comparedEntities: ['wallet_trades', 'signals', 'orders', 'execution_logs'],
    },
    summary: {
      walletTrades: {
        total: toNumber(walletTradeSummary?.total),
        buyCount: toNumber(walletTradeSummary?.buy_count),
        sellCount: toNumber(walletTradeSummary?.sell_count),
        totalSize: toNumber(walletTradeSummary?.total_size),
        grossNotional: toNumber(walletTradeSummary?.gross_notional),
      },
      signals: {
        total: toNumber(signalSummary?.total),
        positiveCount: toNumber(signalSummary?.positive_count),
        negativeCount: toNumber(signalSummary?.negative_count),
        averageStrength: toNumber(signalSummary?.average_strength),
      },
      orders: {
        total: toNumber(orderSummary?.total),
        pendingCount: toNumber(orderSummary?.pending_count),
        openCount: toNumber(orderSummary?.open_count),
        filledCount: toNumber(orderSummary?.filled_count),
        cancelledCount: toNumber(orderSummary?.cancelled_count),
        expiredCount: toNumber(orderSummary?.expired_count),
        totalSize: toNumber(orderSummary?.total_size),
        totalFilledSize: toNumber(orderSummary?.total_filled_size),
      },
      executionLogs: {
        total: toNumber(executionLogSummary?.total),
        successCount: toNumber(executionLogSummary?.success_count),
        errorCount: toNumber(executionLogSummary?.error_count),
      },
    },
    stageBreakdown: stageBreakdown.rows.map((row) => ({
      stage: row.stage,
      count: toNumber(row.count),
    })),
    marketBreakdown: marketBreakdown.rows.map((row) => ({
      marketId: row.market_id,
      logCount: toNumber(row.log_count),
      walletTradeCount: toNumber(row.wallet_trade_count),
      signalCount: toNumber(row.signal_count),
      orderCount: toNumber(row.order_count),
    })),
    recentExecutionLogs: recentLogs.rows,
  };
}

export async function getShadowAudit(req: Request, res: Response): Promise<void> {
  const parsed = shadowAuditQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }

  const audit = await buildShadowAudit(parsed.data);
  res.json(audit);
}

export async function createShadowAuditSnapshot(req: Request, res: Response): Promise<void> {
  const parsed = shadowAuditSnapshotBodySchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }

  const audit = await buildShadowAudit(parsed.data);
  const snapshotLabel = parsed.data.label || 'manual';
  const snapshotNote = parsed.data.note || null;

  const executionLog = await db.createExecutionLog(
    'SHADOW_AUDIT_SNAPSHOT',
    parsed.data.marketId || null,
    null,
    'shadow_audit',
    'success',
    snapshotNote,
    {
      actor: getActor(req),
      label: snapshotLabel,
      note: snapshotNote,
      audit,
    },
    false
  );

  res.status(201).json({
    data: {
      snapshotId: executionLog.id,
      capturedAt: executionLog.occurred_at,
      label: snapshotLabel,
      note: snapshotNote,
      audit,
    },
  });
}

export async function listShadowAuditSnapshots(req: Request, res: Response): Promise<void> {
  const parsed = shadowAuditSnapshotListQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }

  const snapshots = await db.query<ShadowAuditSnapshotRow>(
    `SELECT id, market_id, status, message, context, occurred_at
     FROM execution_logs
     WHERE stage = 'SHADOW_AUDIT_SNAPSHOT'
       AND ($1::text IS NULL OR market_id = $1)
     ORDER BY occurred_at DESC, id DESC
     LIMIT $2`,
    [parsed.data.marketId || null, parsed.data.limit]
  );

  res.json({
    data: snapshots.rows.map((row) => ({
      id: row.id,
      marketId: row.market_id,
      status: row.status,
      note: row.message,
      occurredAt: row.occurred_at,
      context: row.context,
    })),
  });
}
