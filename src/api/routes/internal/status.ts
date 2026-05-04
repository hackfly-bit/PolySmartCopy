import type { Request, Response } from 'express';
import { metricsCollector } from '../../../infrastructure/observability/metrics.js';
import { redis } from '../../../infrastructure/redis/index.js';
import { runtimeRolloutService } from '../../../infrastructure/runtime/rollout-settings.js';

const queueKeys = ['queue:trades', 'queue:fusion', 'queue:execute', 'queue:execute:dlq'] as const;

export async function getInternalStatus(req: Request, res: Response): Promise<void> {
  const rollout = await runtimeRolloutService.getSettings({ forceRefresh: true });
  const metricsSnapshot = metricsCollector.snapshot();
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

  res.json({
    timestamp: Date.now(),
    runtime: {
      executionMode: rollout.executionMode,
      dryRun: rollout.dryRun,
      isReadOnly: rollout.isReadOnly,
      rollout: rollout.rollout,
      source: rollout.source,
      loadedAt: rollout.loadedAt,
    },
    redis: {
      healthy: redisHealthy,
      ping: redisPing,
      status: redis.getStatus(),
    },
    queues: queueLengths,
    metrics: {
      ...metricsSnapshot,
      runtime: {
        executionMode: rollout.executionMode,
        dryRun: rollout.dryRun,
        isReadOnly: rollout.isReadOnly,
        rollout: rollout.rollout,
      },
    },
  });
}
