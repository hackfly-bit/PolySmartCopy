import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../../infrastructure/database/index.js';
import type { Position } from '../../../types/database.js';

const positionsQuerySchema = z.object({
  status: z.enum(['active', 'closed', 'all']).default('active'),
  marketId: z.string().min(1).optional(),
  side: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(200).default(100),
});

interface PositionApiItem {
  id: number;
  marketId: string;
  side: string;
  entryPrice: number;
  size: number;
  status: string;
  conditionId: string | null;
  tokenId: string | null;
  orderId: number | null;
  closedAt: Date | null;
  exitReason: string | null;
  closedPnlUsd: number | null;
  outcome: string | null;
  createdAt: Date | null;
  updatedAt: Date | null;
}

export async function getPositions(req: Request, res: Response): Promise<void> {
  const parsed = positionsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }

  const { status, marketId, side, limit } = parsed.data;
  const statuses =
    status === 'active'
      ? ['open', 'pending']
      : status === 'closed'
        ? ['closed', 'cancelled', 'filled']
        : null;

  const result = await db.query<Position>(
    `SELECT *
     FROM positions
     WHERE ($1::text[] IS NULL OR status = ANY($1))
       AND ($2::text IS NULL OR market_id = $2)
       AND ($3::text IS NULL OR side = $3)
     ORDER BY COALESCE(updated_at, created_at) DESC, id DESC
     LIMIT $4`,
    [statuses, marketId || null, side || null, limit]
  );

  const data: PositionApiItem[] = result.rows.map((row) => ({
    id: row.id,
    marketId: row.market_id,
    side: row.side,
    entryPrice: row.entry_price,
    size: row.size,
    status: row.status,
    conditionId: row.condition_id,
    tokenId: row.token_id,
    orderId: row.order_id,
    closedAt: row.closed_at,
    exitReason: row.exit_reason,
    closedPnlUsd: row.closed_pnl_usd,
    outcome: row.outcome,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }));

  const summary = {
    total: data.length,
    active: data.filter((item) => item.status === 'open' || item.status === 'pending').length,
    closed: data.filter((item) => item.status === 'closed' || item.status === 'cancelled' || item.status === 'filled')
      .length,
    grossSize: data.reduce((sum, item) => sum + Number(item.size || 0), 0),
    pnlUsd: data.reduce((sum, item) => sum + Number(item.closedPnlUsd || 0), 0),
  };

  res.json({ data, summary });
}
