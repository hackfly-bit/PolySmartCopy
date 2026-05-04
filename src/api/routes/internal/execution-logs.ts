import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../../infrastructure/database/index.js';
import type { ExecutionLog } from '../../../types/database.js';

const executionLogsQuerySchema = z.object({
  marketId: z.string().min(1).optional(),
  stage: z.string().min(1).optional(),
  status: z.string().min(1).optional(),
  action: z.string().min(1).optional(),
  limit: z.coerce.number().int().positive().max(200).default(100),
});

const executionLogParamsSchema = z.object({
  id: z.coerce.number().int().positive(),
});

interface ExecutionLogApiItem {
  id: number;
  stage: string;
  marketId: string | null;
  action: string | null;
  status: string;
  message: string | null;
  context: Record<string, unknown> | null;
  occurredAt: Date | null;
}

export async function getExecutionLogs(req: Request, res: Response): Promise<void> {
  const parsed = executionLogsQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }

  const { marketId, stage, status, action, limit } = parsed.data;

  const result = await db.query<ExecutionLog>(
    `SELECT *
     FROM execution_logs
     WHERE ($1::text IS NULL OR market_id = $1)
       AND ($2::text IS NULL OR stage = $2)
       AND ($3::text IS NULL OR status = $3)
       AND ($4::text IS NULL OR action = $4)
     ORDER BY occurred_at DESC, id DESC
     LIMIT $5`,
    [marketId || null, stage || null, status || null, action || null, limit]
  );

  const data: ExecutionLogApiItem[] = result.rows.map((row) => ({
    id: row.id,
    stage: row.stage,
    marketId: row.market_id,
    action: row.action,
    status: row.status,
    message: row.message,
    context: row.context as Record<string, unknown> | null,
    occurredAt: row.occurred_at,
  }));

  res.json({ data });
}

export async function getExecutionLogById(req: Request, res: Response): Promise<void> {
  const parsed = executionLogParamsSchema.safeParse(req.params);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid id', details: parsed.error.flatten() });
    return;
  }

  const { id } = parsed.data;

  const result = await db.query<ExecutionLog>('SELECT * FROM execution_logs WHERE id = $1 LIMIT 1', [id]);
  if (result.rows.length === 0) {
    res.status(404).json({ error: 'Execution log not found' });
    return;
  }

  const row = result.rows[0];
  const data: ExecutionLogApiItem = {
    id: row.id,
    stage: row.stage,
    marketId: row.market_id,
    action: row.action,
    status: row.status,
    message: row.message,
    context: row.context as Record<string, unknown> | null,
    occurredAt: row.occurred_at,
  };

  res.json({ data });
}
