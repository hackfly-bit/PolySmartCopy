import { config } from '../../config/index.js';

type HttpMethod =
  | 'GET'
  | 'POST'
  | 'PUT'
  | 'PATCH'
  | 'DELETE'
  | 'OPTIONS'
  | 'HEAD'
  | 'OTHER';

interface RouteMetric {
  count: number;
  errors: number;
  totalDurationMs: number;
  maxDurationMs: number;
  minDurationMs: number;
}

export interface MetricsSnapshot {
  startedAt: string;
  uptimeMs: number;
  runtime: {
    executionMode: string;
    decisionMode: string;
    dryRun: boolean;
    isReadOnly: boolean;
    rollout: {
      tradeProcessingEnabled: boolean;
      fusionProcessingEnabled: boolean;
      executionProcessingEnabled: boolean;
      orderSyncEnabled: boolean;
    };
  };
  requests: {
    total: number;
    errors: number;
    active: number;
    byMethod: Record<HttpMethod, number>;
    byRoute: Record<string, RouteMetric>;
  };
  worker: {
    processedTrades: number;
    processedFusion: number;
    processedExecution: number;
    blockedExecution: number;
    syncRuns: number;
    syncErrors: number;
    skippedExecution: number;
    walletsPolled: number;
    walletTradesDetected: number;
    manualDecisions: number;
    llmDecisions: number;
    llmFallbacks: number;
  };
  polymarket: {
    authFailures: number;
    rateLimitHits: number;
  };
}

class MetricsCollector {
  private startedAt = new Date();
  private activeRequests = 0;
  private totalRequests = 0;
  private totalErrors = 0;
  private byMethod: Record<HttpMethod, number> = {
    GET: 0,
    POST: 0,
    PUT: 0,
    PATCH: 0,
    DELETE: 0,
    OPTIONS: 0,
    HEAD: 0,
    OTHER: 0,
  };
  private byRoute = new Map<string, RouteMetric>();
  private worker = {
    processedTrades: 0,
    processedFusion: 0,
    processedExecution: 0,
    blockedExecution: 0,
    syncRuns: 0,
    syncErrors: 0,
    skippedExecution: 0,
    walletsPolled: 0,
    walletTradesDetected: 0,
    manualDecisions: 0,
    llmDecisions: 0,
    llmFallbacks: 0,
  };
  private polymarket = {
    authFailures: 0,
    rateLimitHits: 0,
  };

  requestStarted(method: string): void {
    const upper = method.toUpperCase();
    const safeMethod: HttpMethod = (upper in this.byMethod ? upper : 'OTHER') as HttpMethod;
    this.totalRequests += 1;
    this.activeRequests += 1;
    this.byMethod[safeMethod] += 1;
  }

  requestFinished(routeKey: string, durationMs: number, statusCode: number): void {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
    if (statusCode >= 400) {
      this.totalErrors += 1;
    }

    const existing = this.byRoute.get(routeKey) ?? {
      count: 0,
      errors: 0,
      totalDurationMs: 0,
      maxDurationMs: 0,
      minDurationMs: Number.MAX_SAFE_INTEGER,
    };

    existing.count += 1;
    if (statusCode >= 400) {
      existing.errors += 1;
    }
    existing.totalDurationMs += durationMs;
    existing.maxDurationMs = Math.max(existing.maxDurationMs, durationMs);
    existing.minDurationMs = Math.min(existing.minDurationMs, durationMs);
    this.byRoute.set(routeKey, existing);
  }

  incrementWorkerCounter(
    key:
      | 'processedTrades'
      | 'processedFusion'
      | 'processedExecution'
      | 'blockedExecution'
      | 'syncRuns'
      | 'syncErrors'
      | 'skippedExecution'
      | 'walletsPolled'
      | 'walletTradesDetected'
      | 'manualDecisions'
      | 'llmDecisions'
      | 'llmFallbacks',
    amount = 1
  ): void {
    this.worker[key] += amount;
  }

  incrementPolymarketCounter(key: 'authFailures' | 'rateLimitHits', amount = 1): void {
    this.polymarket[key] += amount;
  }

  snapshot(): MetricsSnapshot {
    const byRouteObject: Record<string, RouteMetric> = {};
    for (const [key, value] of this.byRoute.entries()) {
      byRouteObject[key] = value;
    }

    return {
      startedAt: this.startedAt.toISOString(),
      uptimeMs: Date.now() - this.startedAt.getTime(),
      runtime: {
        executionMode: config.EXECUTION_MODE,
        decisionMode: config.DECISION_MODE,
        dryRun: config.DRY_RUN,
        isReadOnly: config.IS_READ_ONLY,
        rollout: {
          tradeProcessingEnabled: config.ENABLE_TRADE_PROCESSING,
          fusionProcessingEnabled: config.ENABLE_FUSION_PROCESSING,
          executionProcessingEnabled: config.ENABLE_EXECUTION_PROCESSING,
          orderSyncEnabled: config.ENABLE_ORDER_SYNC,
        },
      },
      requests: {
        total: this.totalRequests,
        errors: this.totalErrors,
        active: this.activeRequests,
        byMethod: this.byMethod,
        byRoute: byRouteObject,
      },
      worker: this.worker,
      polymarket: this.polymarket,
    };
  }
}

export const metricsCollector = new MetricsCollector();
