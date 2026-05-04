import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../../infrastructure/database/index.js';
import { metricsCollector } from '../../../infrastructure/observability/metrics.js';
import { redis } from '../../../infrastructure/redis/index.js';
import { runtimeRolloutService } from '../../../infrastructure/runtime/rollout-settings.js';
import { buildShadowAudit } from './shadow-audit.js';

const cutoverSummaryQuerySchema = z.object({
  marketId: z.string().min(1).optional(),
  minutes: z.coerce.number().int().positive().max(1440).default(60),
  recentLimit: z.coerce.number().int().positive().max(50).default(10),
});

interface LatestSnapshotRow {
  id: number;
  market_id: string | null;
  status: string;
  message: string | null;
  context: Record<string, unknown> | null;
  occurred_at: Date | null;
}

const queueKeys = ['queue:trades', 'queue:fusion', 'queue:execute', 'queue:execute:dlq'] as const;

export async function getCutoverSummary(req: Request, res: Response): Promise<void> {
  const parsed = cutoverSummaryQuerySchema.safeParse(req.query);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid query', details: parsed.error.flatten() });
    return;
  }

  const { marketId, minutes, recentLimit } = parsed.data;

  const [rollout, dbHealthy, shadowAudit, latestSnapshotResult] = await Promise.all([
    runtimeRolloutService.getSettings({ forceRefresh: true }),
    db.ping().catch(() => false),
    buildShadowAudit({ marketId, minutes, recentLimit }),
    db.query<LatestSnapshotRow>(
      `SELECT id, market_id, status, message, context, occurred_at
       FROM execution_logs
       WHERE stage = 'SHADOW_AUDIT_SNAPSHOT'
         AND ($1::text IS NULL OR market_id = $1)
       ORDER BY occurred_at DESC, id DESC
       LIMIT 1`,
      [marketId || null]
    ),
  ]);

  let redisHealthy = false;
  let redisPing: string | null = null;
  let queueLengths: Record<string, number> = {};

  try {
    redisPing = await redis.ping();
    redisHealthy = redisPing === 'PONG';
    queueLengths = await redis.getListLengths([...queueKeys]);
  } catch {
    redisHealthy = false;
    queueLengths = Object.fromEntries(queueKeys.map((key) => [key, -1]));
  }

  const latestSnapshot = latestSnapshotResult.rows[0] || null;
  const metricsSnapshot = metricsCollector.snapshot();
  const overallHealthy = dbHealthy && redisHealthy;
  const pendingQueues = Object.entries(queueLengths)
    .filter(([key]) => key !== 'queue:execute:dlq')
    .reduce((sum, [, value]) => sum + value, 0);
  const dlqCount = queueLengths['queue:execute:dlq'] ?? 0;

  res.status(overallHealthy ? 200 : 503).json({
    status: overallHealthy ? 'ok' : 'degraded',
    timestamp: Date.now(),
    checks: {
      database: dbHealthy ? 'up' : 'down',
      redis: redisHealthy ? 'up' : 'down',
    },
    runtime: {
      executionMode: rollout.executionMode,
      dryRun: rollout.dryRun,
      isReadOnly: rollout.isReadOnly,
      rollout: rollout.rollout,
      source: rollout.source,
      loadedAt: rollout.loadedAt,
    },
    queues: {
      lengths: queueLengths,
      pendingTotal: pendingQueues,
      dlqCount,
    },
    redis: {
      healthy: redisHealthy,
      ping: redisPing,
      status: redis.getStatus(),
    },
    metrics: {
      ...metricsSnapshot,
      runtime: {
        executionMode: rollout.executionMode,
        dryRun: rollout.dryRun,
        isReadOnly: rollout.isReadOnly,
        rollout: rollout.rollout,
      },
    },
    shadowAudit,
    latestSnapshot: latestSnapshot
      ? {
          id: latestSnapshot.id,
          marketId: latestSnapshot.market_id,
          status: latestSnapshot.status,
          note: latestSnapshot.message,
          occurredAt: latestSnapshot.occurred_at,
          context: latestSnapshot.context,
        }
      : null,
  });
}
