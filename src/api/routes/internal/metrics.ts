import type { Request, Response } from 'express';
import { metricsCollector } from '../../../infrastructure/observability/metrics.js';
import { runtimeRolloutService } from '../../../infrastructure/runtime/rollout-settings.js';

export async function getMetrics(req: Request, res: Response): Promise<void> {
  const snapshot = metricsCollector.snapshot();
  const rollout = await runtimeRolloutService.getSettings();

  res.json({
    ...snapshot,
    runtime: {
      executionMode: rollout.executionMode,
      decisionMode: rollout.decisionMode,
      dryRun: rollout.dryRun,
      isReadOnly: rollout.isReadOnly,
      rollout: rollout.rollout,
    },
  });
}
