import { logger } from '../infrastructure/logging/index.js';
import { redis } from '../infrastructure/redis/index.js';
import { db } from '../infrastructure/database/index.js';
import { fusionEngineService } from '../infrastructure/fusion/engine.js';
import { orderExecutionService } from '../infrastructure/polymarket/order-execution.js';
import { syncMarketCatalog } from '../infrastructure/polymarket/market-catalog-sync.js';
import { metricsCollector } from '../infrastructure/observability/metrics.js';
import { config } from '../config/index.js';
import { runtimeRolloutService, type RuntimeRolloutSettings } from '../infrastructure/runtime/rollout-settings.js';
import type { Signal, Wallet } from '../types/database.js';
import { isMainEntrypoint } from '../utils/runtime-mode.js';
import { validateExecution } from '../services/executionGuard.js';
import { classifyError } from '../utils/errorClassifier.js';

export interface TradeJob {
  id: string;
  txHash: string;
  logIndex: string;
  market: string;
  side: 'BUY' | 'SELL';
  size: string;
  price: string;
  timestamp: number;
  walletId?: number;
  walletAddress?: string;
  conditionId?: string;
  tokenId?: string;
  outcome?: string;
  source?: 'webhook' | 'wallet-monitor';
}

interface FusionJob {
  id: string;
  marketId: string;
  side: 'BUY' | 'SELL';
  conditionId: string;
  tokenId?: string;
}

interface ExecuteJob {
  id: string;
  marketId: string;
  conditionId: string;
  tokenId: string;
  side: 'BUY' | 'SELL';
  size: number;
  price: number;
  attempts?: number;
}

export class Worker {
  private readonly maxSignalStrength = 9.9999;
  private running = false;
  private lastOrderSyncAt = 0;
  private lastWalletMonitorAt = 0;
  private lastMarketCatalogSyncAt = 0;
  private readonly loopIntervalMs = 500;
  private readonly syncIntervalMs = 15000;
  private readonly walletMonitorIntervalMs = 15000;
  private readonly marketCatalogSyncIntervalMs = 5 * 60 * 1000;
  private readonly walletMonitorTradesLimit = 100;
  private readonly walletMonitorDedupeTtlSeconds = 86400 * 7;
  private readonly maxExecuteAttempts = 3;

  async start(): Promise<void> {
    this.running = true;
    const rollout = await runtimeRolloutService.getSettings({ forceRefresh: true });
    logger.info('Worker started', rollout);
    await this.runLoop();
  }

  async stop(): Promise<void> {
    this.running = false;
    logger.info('Worker stopped');
  }

  private async runLoop(): Promise<void> {
    while (this.running) {
      try {
        const rollout = await runtimeRolloutService.getSettings();
        await this.maybeMonitorWalletTrades(rollout);
        await this.maybeSyncMarketCatalog(rollout);
        await this.processTradeJobs(rollout);
        await this.processFusionJobs(rollout);
        await this.processExecuteJobs(rollout);
        await this.maybeSyncOpenOrders(rollout);
      } catch (error) {
        logger.error('Worker loop error', { error });
      }
      await this.sleep(this.loopIntervalMs);
    }
  }

  private async processTradeJobs(rollout: RuntimeRolloutSettings): Promise<void> {
    if (!rollout.rollout.tradeProcessingEnabled) {
      return;
    }

    const jobData = await redis.rpop('queue:trades');
    if (!jobData) return;

    const job: TradeJob = JSON.parse(jobData);
    logger.info('Processing trade job', { jobId: job.id, market: job.market });

    const normalized = await this.normalizeTradeJob(job);
    if (!normalized) {
      await db.createExecutionLog(
        'TRADE_JOB_REJECTED',
        job.conditionId || job.market,
        job.walletAddress || null,
        'worker',
        'error',
        'Trade job rejected: missing or invalid wallet identity',
        { jobId: job.id, source: job.source || 'unknown' },
        false
      );
      logger.warn('Trade job rejected', {
        jobId: job.id,
        source: job.source,
        walletId: job.walletId,
        walletAddress: job.walletAddress,
      });
      return;
    }

    const startTime = Date.now();

    try {
      await db.createExecutionLog(
        'WORKER_RECEIVED',
        normalized.conditionId,
        null,
        'worker',
        'pending',
        null,
        {
          jobId: normalized.id,
          txHash: normalized.txHash,
          source: normalized.source || 'unknown',
          walletId: normalized.walletId,
          walletAddress: normalized.walletAddress,
        },
        null
      );

      await this.processWalletTrade(normalized);
      await this.aggregateSignal(normalized);

      const executionTime = Date.now() - startTime;
      await db.createExecutionLog(
        'WORKER_COMPLETED',
        normalized.conditionId,
        null,
        'worker',
        'success',
        null,
        { jobId: normalized.id, executionTimeMs: executionTime },
        true
      );
      metricsCollector.incrementWorkerCounter('processedTrades');
    } catch (error) {
      logger.error('Job processing failed', { jobId: normalized.id, error });

      await db.createExecutionLog(
        'WORKER_FAILED',
        normalized.conditionId,
        null,
        'worker',
        'error',
        String(error),
        { jobId: normalized.id, error: String(error) },
        false
      );
    }
  }

  private async processWalletTrade(job: Required<Pick<TradeJob, 'id' | 'txHash' | 'side' | 'price' | 'size' | 'walletId' | 'conditionId'>> & TradeJob): Promise<void> {
    logger.debug('Processing wallet trade', { txHash: job.txHash, market: job.market });

    await db.createWalletTrade(
      job.walletId,
      job.conditionId,
      job.side,
      parseFloat(job.price),
      parseFloat(job.size),
      job.conditionId,
      job.tokenId
    );

    await db.createExecutionLog(
      'WALLET_TRADE_CREATED',
      job.conditionId,
      null,
      'wallet_trade',
      'success',
      null,
      {
        txHash: job.txHash,
        walletId: job.walletId,
        walletAddress: job.walletAddress,
        source: job.source || 'unknown',
      },
      true
    );
  }

  private async aggregateSignal(job: Required<Pick<TradeJob, 'walletId' | 'conditionId'>> & TradeJob): Promise<void> {
    logger.debug('Aggregating signal', { market: job.market });

    const direction = job.side === 'BUY' ? 1 : -1;
    const rawStrength = parseFloat(job.size) * parseFloat(job.price);
    const strength = this.normalizeSignalStrength(rawStrength);
    if (strength !== rawStrength) {
      logger.warn('Signal strength clipped to fit DB numeric range', {
        marketId: job.conditionId,
        walletId: job.walletId,
        rawStrength,
        clippedStrength: strength,
      });
    }
    const signal = await db.createSignal(
      job.conditionId,
      direction,
      strength,
      job.walletId,
      job.conditionId,
      job.tokenId
    );

    await db.createExecutionLog(
      'SIGNAL_AGGREGATED',
      job.conditionId,
      null,
      'signal',
      'success',
      null,
      {
        signalId: signal.id,
        direction,
        strength,
        rawStrength,
        walletId: job.walletId,
        walletAddress: job.walletAddress,
      },
      null
    );

    await this.scheduleFusionDebounce({
      id: `fusion-${job.id}`,
      marketId: job.conditionId,
      side: job.side,
      conditionId: job.conditionId,
      tokenId: job.tokenId,
    });
  }

  private async processFusionJobs(rollout: RuntimeRolloutSettings): Promise<void> {
    if (!rollout.rollout.fusionProcessingEnabled) {
      return;
    }

    const fusionData = await redis.rpop('queue:fusion');
    if (!fusionData) return;

    const job: FusionJob = JSON.parse(fusionData);
    logger.debug('Processing fusion job', { fusionJobId: job.id, marketId: job.marketId });

    await db.createExecutionLog(
      'FUSION_STARTED',
      job.marketId,
      null,
      'fusion',
      'pending',
      null,
      { fusionJobId: job.id, side: job.side },
      null
    );

    const signals = await this.getRecentSignals(job.marketId);
    const walletScores = await this.getWalletScores(job.marketId);
    const decision = await fusionEngineService.makeDecision({
      marketId: job.marketId,
      conditionId: job.conditionId,
      tokenId: job.tokenId || signals.find((signal) => signal.token_id)?.token_id || undefined,
      signals,
      walletScores,
    });

    if (decision.decision !== 'EXECUTE' || !decision.suggestedSize || !decision.suggestedPrice) {
      logger.info('Fusion skipped execution', { fusionJobId: job.id, reason: decision.reason });
      metricsCollector.incrementWorkerCounter('processedFusion');
      return;
    }

    let executeTokenId: string | null = null;
    const marketToken = await db.getMarketTokenByConditionId(job.conditionId, job.side);
    if (marketToken) {
      executeTokenId = marketToken.token_id;
    } else {
      const fallbackTokenId = job.tokenId || signals.find((signal) => signal.token_id)?.token_id || null;
      if (fallbackTokenId) {
        executeTokenId = fallbackTokenId;
        const observedToken = await db.ensureObservedMarketToken(job.conditionId, fallbackTokenId, job.side, {
          source: 'fusion-fallback',
          fusionJobId: job.id,
          conditionId: job.conditionId,
          side: job.side,
          tokenId: fallbackTokenId,
          signalCount: signals.length,
        });
        logger.warn('Fusion token lookup fell back to job or signal token', {
          fusionJobId: job.id,
          conditionId: job.conditionId,
          side: job.side,
          tokenId: fallbackTokenId,
          source: job.tokenId ? 'fusion-job' : 'recent-signal',
          observedTokenStored: Boolean(observedToken),
        });
        if (observedToken) {
          await db.createExecutionLog(
            'MARKET_TOKEN_OBSERVED',
            job.marketId,
            null,
            'fusion',
            'success',
            'Observed token stored from fallback token lookup',
            {
              fusionJobId: job.id,
              conditionId: job.conditionId,
              side: job.side,
              tokenId: fallbackTokenId,
              source: job.tokenId ? 'fusion-job' : 'recent-signal',
            },
            false
          );
        }
      }
    }
    if (!executeTokenId) {
      await db.createExecutionLog(
        'FUSION_SKIPPED',
        job.marketId,
        null,
        'fusion',
        'error',
        'No market token found for condition + side',
        {
          conditionId: job.conditionId,
          side: job.side,
          fusionJobTokenId: job.tokenId || null,
          recentSignalTokenIds: Array.from(new Set(signals.map((signal) => signal.token_id).filter(Boolean))),
        },
        false
      );
      return;
    }

    await this.enqueueExecuteTrade({
      id: `exec-${job.id}`,
      marketId: job.marketId,
      conditionId: job.conditionId,
      tokenId: executeTokenId,
      side: job.side,
      size: decision.suggestedSize,
      price: decision.suggestedPrice,
    });
    metricsCollector.incrementWorkerCounter('processedFusion');
  }

  private async processExecuteJobs(rollout: RuntimeRolloutSettings): Promise<void> {
    if (!rollout.rollout.executionProcessingEnabled) {
      return;
    }

    const executeData = await redis.rpop('queue:execute');
    if (!executeData) return;

    const job: ExecuteJob = JSON.parse(executeData);
    logger.info('Processing execute job', { executeJobId: job.id, marketId: job.marketId });

    try {
      if (rollout.isReadOnly) {
        await db.createExecutionLog(
          'EXECUTE_SKIPPED_READ_ONLY',
          job.marketId,
          null,
          'execute',
          'success',
          'Read-only mode enabled: execute job not submitted to Polymarket',
          { executeJobId: job.id, executionMode: rollout.executionMode, job },
          false
        );
        logger.info('Execute job skipped in read-only mode', {
          executeJobId: job.id,
          marketId: job.marketId,
          side: job.side,
          size: job.size,
          price: job.price,
        });
        metricsCollector.incrementWorkerCounter('skippedExecution');
        return;
      }

      const validation = await validateExecution({
        marketId: job.marketId,
        conditionId: job.conditionId,
        tokenId: job.tokenId,
        side: job.side,
        size: job.size,
        price: job.price,
      });

      if (!validation.isValid) {
        logger.warn('Execution blocked by guard', {
          event: 'EXECUTION_BLOCKED',
          reason: validation.reason,
          marketId: job.marketId,
          tokenId: job.tokenId,
        });

        await db.createExecutionLog(
          'EXECUTE_BLOCKED',
          job.marketId,
          null,
          'execute',
          'error',
          validation.reason || 'Blocked by guard',
          { executeJobId: job.id, reason: validation.reason },
          false
        );

        if (validation.retryable) {
          const attempts = (job.attempts || 0) + 1;
          const retryJob: ExecuteJob = { ...job, attempts };
          if (attempts >= this.maxExecuteAttempts) {
            await redis.lpush('queue:execute:dlq', JSON.stringify(retryJob));
          } else {
            await redis.lpush('queue:execute', JSON.stringify(retryJob));
          }
        } else {
          // Immediately send to DLQ
          await redis.lpush('queue:execute:dlq', JSON.stringify(job));
        }
        metricsCollector.incrementWorkerCounter('blockedExecution');
        return;
      }

      const result = await orderExecutionService.executeOrder({
        marketId: job.marketId,
        conditionId: job.conditionId,
        tokenId: job.tokenId,
        side: job.side,
        size: job.size,
        price: job.price,
      });

      if (!result.success) {
        await this.handleExecuteFailure(job, result.error || 'Unknown execute error', result.rawResponse);
        return;
      }

      metricsCollector.incrementWorkerCounter('processedExecution');
    } catch (error) {
      await this.handleExecuteFailure(job, String(error));
    }
  }

  private async enqueueExecuteTrade(job: ExecuteJob): Promise<void> {
    await redis.lpush('queue:execute', JSON.stringify(job));
    logger.info('Execute trade enqueued', { executeJobId: job.id, marketId: job.marketId });
  }

  private async getRecentSignals(marketId: string, seconds = 60): Promise<Signal[]> {
    const signals = await db.query<Signal>(
      `SELECT * FROM signals
       WHERE market_id = $1
       AND created_at > NOW() - INTERVAL '${seconds} seconds'
       ORDER BY created_at DESC`,
      [marketId]
    );
    return signals.rows;
  }

  private async getWalletScores(marketId: string): Promise<Record<number, number>> {
    const wallets = await db.query<{ id: number; weight: number }>(
      `SELECT w.id, w.weight
       FROM wallets w
       WHERE w.id IN (SELECT DISTINCT wallet_id FROM signals WHERE market_id = $1)`,
      [marketId]
    );

    const scores: Record<number, number> = {};
    for (const w of wallets.rows) {
      scores[w.id] = w.weight;
    }
    return scores;
  }

  private async scheduleFusionDebounce(job: FusionJob): Promise<void> {
    const debounceKey = `debounce:fusion:${job.marketId}`;
    const exists = await redis.exists(debounceKey);

    if (!exists) {
      await redis.set(debounceKey, Date.now().toString(), 60);
      await redis.lpush('queue:fusion', JSON.stringify(job));
      logger.debug('Fusion debounced scheduled', { marketId: job.marketId });
    } else {
      logger.debug('Fusion already debounced, skipping', { marketId: job.marketId });
    }
  }

  private async maybeMonitorWalletTrades(rollout: RuntimeRolloutSettings): Promise<void> {
    if (!rollout.rollout.tradeProcessingEnabled) {
      return;
    }

    const now = Date.now();
    if (now - this.lastWalletMonitorAt < this.walletMonitorIntervalMs) {
      return;
    }
    this.lastWalletMonitorAt = now;

    const wallets = await db.listWallets();
    if (wallets.length === 0) {
      return;
    }
    metricsCollector.incrementWorkerCounter('walletsPolled', wallets.length);

    let detected = 0;
    for (const wallet of wallets) {
      detected += await this.pollWalletTrades(wallet);
    }

    await db.createExecutionLog(
      'WALLET_MONITOR_POLLED',
      null,
      null,
      'wallet_monitor',
      'success',
      null,
      { walletCount: wallets.length, detectedTrades: detected },
      null
    );
  }

  private async maybeSyncMarketCatalog(rollout: RuntimeRolloutSettings): Promise<void> {
    if (!rollout.rollout.tradeProcessingEnabled) {
      return;
    }

    const now = Date.now();
    if (now - this.lastMarketCatalogSyncAt < this.marketCatalogSyncIntervalMs) {
      return;
    }
    this.lastMarketCatalogSyncAt = now;

    try {
      const result = await syncMarketCatalog();

      await db.createExecutionLog(
        'MARKET_CATALOG_SYNCED',
        null,
        null,
        'market_sync',
        'success',
        null,
        result,
        null
      );
    } catch (error) {
      logger.error('Market catalog sync failed', { error: String(error) });
      await db.createExecutionLog(
        'MARKET_CATALOG_SYNC_ERROR',
        null,
        null,
        'market_sync',
        'error',
        String(error),
        null,
        false
      );
    }
  }

  private async pollWalletTrades(wallet: Wallet): Promise<number> {
    const normalizedAddress = wallet.address.trim();
    if (!normalizedAddress) {
      return 0;
    }

    const checkpointKey = `wallet-monitor:last-ts:${wallet.id}`;
    const dedupePrefix = `wallet-monitor:dedupe:${wallet.id}`;
    const tradesUrl = `https://data-api.polymarket.com/trades?user=${encodeURIComponent(normalizedAddress)}&limit=${this.walletMonitorTradesLimit}`;

    try {
      const response = await fetch(tradesUrl, { headers: { Accept: 'application/json' } });
      if (!response.ok) {
        logger.warn('Wallet monitor trade request failed', {
          walletId: wallet.id,
          address: normalizedAddress,
          status: response.status,
        });
        return 0;
      }

      const payload = (await response.json()) as unknown;
      const tradeRows = this.extractTradesPayload(payload);
      if (tradeRows.length === 0) {
        return 0;
      }

      let maxSeenTimestamp = 0;
      for (const row of tradeRows) {
        const ts = this.parseTradeTimestamp(row);
        if (ts > maxSeenTimestamp) maxSeenTimestamp = ts;
      }
      if (!maxSeenTimestamp) {
        return 0;
      }

      const checkpointRaw = await redis.get(checkpointKey);
      if (!checkpointRaw) {
        await redis.set(checkpointKey, String(maxSeenTimestamp));
        logger.info('Wallet monitor initialized checkpoint', {
          walletId: wallet.id,
          lastTimestamp: maxSeenTimestamp,
        });
        return 0;
      }

      const checkpointTs = Number.parseInt(checkpointRaw, 10);
      const baselineTs = Number.isFinite(checkpointTs) ? checkpointTs : 0;

      const candidateJobs: TradeJob[] = [];
      for (const row of tradeRows) {
        const job = this.mapWalletTradeToJob(row, wallet);
        if (!job || job.timestamp < baselineTs) {
          continue;
        }
        candidateJobs.push(job);
      }

      candidateJobs.sort((a, b) => a.timestamp - b.timestamp);

      let enqueued = 0;
      let latestTs = baselineTs;
      for (const job of candidateJobs) {
        const sourceRow = tradeRows.find((row) => {
          const rowTxHash = this.pickString(
            row['transactionHash'],
            row['txHash'],
            row['hash'],
            row['tradeHash'],
            row['id']
          );
          const rowLogIndex = this.pickString(row['logIndex'], row['index'], row['id']) || String(job.timestamp);
          return rowTxHash === job.txHash && rowLogIndex === job.logIndex;
        }) || null;
        const resolvedTokenId = await this.ensureTradeMarketPrerequisites(job, sourceRow, wallet);
        if (!resolvedTokenId) {
          await db.createExecutionLog(
            'TRADE_JOB_REJECTED',
            job.conditionId || job.market,
            job.walletAddress || wallet.address,
            'wallet_monitor',
            'error',
            'Trade rejected: market metadata or token mapping incomplete',
            {
              walletId: wallet.id,
              walletAddress: wallet.address,
              txHash: job.txHash,
              logIndex: job.logIndex,
              conditionId: job.conditionId || job.market,
              side: job.side,
              source: 'wallet-monitor',
            },
            false
          );
          continue;
        }
        job.tokenId = resolvedTokenId;

        const dedupeId = `${job.txHash}:${job.logIndex}:${job.conditionId || job.market}`;
        const dedupeKey = `${dedupePrefix}:${dedupeId}`;
        const exists = await redis.exists(dedupeKey);
        if (exists) {
          continue;
        }

        await redis.set(dedupeKey, '1', this.walletMonitorDedupeTtlSeconds);
        await redis.lpush('queue:trades', JSON.stringify(job));
        enqueued += 1;
        latestTs = Math.max(latestTs, job.timestamp);

        await db.createExecutionLog(
          'WALLET_TRADE_DETECTED',
          job.conditionId || job.market,
          job.walletAddress || wallet.address,
          'wallet_monitor',
          'success',
          null,
          {
            walletId: wallet.id,
            walletAddress: wallet.address,
            txHash: job.txHash,
            logIndex: job.logIndex,
            source: 'wallet-monitor',
          },
          null
        );
      }

      if (latestTs > baselineTs) {
        await redis.set(checkpointKey, String(latestTs));
      }

      if (enqueued > 0) {
        metricsCollector.incrementWorkerCounter('walletTradesDetected', enqueued);
      }
      return enqueued;
    } catch (error) {
      logger.error('Wallet monitor polling failed', {
        walletId: wallet.id,
        address: wallet.address,
        error: String(error),
      });
      return 0;
    }
  }

  private async ensureTradeMarketPrerequisites(
    job: TradeJob,
    sourceRow: Record<string, unknown> | null,
    wallet: Wallet
  ): Promise<string | null> {
    const conditionId = job.conditionId || job.market;
    if (!conditionId) {
      return null;
    }

    const market = await db.ensureObservedMarket({
      conditionId,
      slug: this.pickString(sourceRow?.['slug']) || null,
      title: this.pickString(sourceRow?.['title']) || null,
      question: this.pickString(sourceRow?.['question']) || null,
      description: this.pickString(sourceRow?.['description']) || null,
      category: this.pickString(sourceRow?.['category']) || null,
      active: this.parseBooleanLike(sourceRow?.['active']),
      closed: this.parseBooleanLike(sourceRow?.['closed']),
      minimumTickSize: this.parseTradeNumber(sourceRow?.['minimumTickSize'] ?? sourceRow?.['minimum_tick_size']) || null,
      negRisk: this.parseBooleanLike(sourceRow?.['negRisk'] ?? sourceRow?.['neg_risk']),
      rawPayload: {
        source: 'wallet-monitor',
        walletId: wallet.id,
        walletAddress: wallet.address,
        trade: sourceRow || {
          txHash: job.txHash,
          logIndex: job.logIndex,
          conditionId,
          tokenId: job.tokenId || null,
          side: job.side,
          size: job.size,
          price: job.price,
          timestamp: job.timestamp,
        },
      },
    });
    if (!market) {
      return null;
    }

    let tokenId = job.tokenId || null;
    if (tokenId) {
      const stored = await db.ensureObservedMarketToken(
        conditionId,
        tokenId,
        job.side,
        {
          source: 'wallet-monitor',
          walletId: wallet.id,
          walletAddress: wallet.address,
          trade: sourceRow || null,
        },
        job.outcome || null
      );
      if (!stored) {
        return null;
      }
      return tokenId;
    }

    const byCondition = await db.getMarketTokenByConditionId(conditionId, job.side);
    if (byCondition?.token_id) {
      return byCondition.token_id;
    }

    await syncMarketCatalog(conditionId);
    const hydratedToken = await db.getMarketTokenByConditionId(conditionId, job.side);
    if (hydratedToken?.token_id) {
      return hydratedToken.token_id;
    }

    return null;
  }

  private extractTradesPayload(payload: unknown): Array<Record<string, unknown>> {
    if (Array.isArray(payload)) {
      return payload.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
    }
    if (typeof payload !== 'object' || payload === null) {
      return [];
    }
    const data = (payload as { data?: unknown }).data;
    if (!Array.isArray(data)) {
      return [];
    }
    return data.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
  }

  private mapWalletTradeToJob(row: Record<string, unknown>, wallet: Wallet): TradeJob | null {
    const side = this.parseTradeSide(row);
    if (!side) {
      return null;
    }

    const timestamp = this.parseTradeTimestamp(row);
    if (!timestamp) {
      return null;
    }

    const price = this.parseTradeNumber(row.price ?? row['matchedPrice'] ?? row['avgPrice']);
    const size = this.parseTradeNumber(row.size ?? row['amount'] ?? row['tradeSize']);
    if (!price || !size) {
      return null;
    }

    const conditionId = this.pickString(
      row['conditionId'],
      row['condition_id'],
      row['market'],
      row['marketId'],
      row['market_id']
    );
    if (!conditionId) {
      return null;
    }

    const tokenId = this.pickString(
      row['tokenId'],
      row['token_id'],
      row['tokenID'],
      row['asset'],
      row['asset_id'],
      row['assetId'],
      row['clobTokenId'],
      row['clob_token_id']
    ) || undefined;
    const txHash = this.pickString(
      row['transactionHash'],
      row['txHash'],
      row['hash'],
      row['tradeHash'],
      row['id']
    ) || `wallet-monitor-${wallet.id}-${timestamp}`;
    const logIndex = this.pickString(row['logIndex'], row['index'], row['id']) || String(timestamp);
    const outcome = this.pickString(row['outcome'], row['outcomeIndex']) || undefined;

    return {
      id: `wm-${wallet.id}-${txHash}-${logIndex}`,
      txHash,
      logIndex,
      market: conditionId,
      side,
      size: String(size),
      price: String(price),
      timestamp,
      walletId: wallet.id,
      walletAddress: wallet.address,
      conditionId,
      tokenId,
      outcome,
      source: 'wallet-monitor',
    };
  }

  private parseTradeTimestamp(row: Record<string, unknown>): number {
    const candidates = [
      row['timestamp'],
      row['time'],
      row['createdAt'],
      row['created_at'],
      row['lastUpdate'],
      row['last_update'],
      row['matchedTime'],
      row['transactionDate'],
    ];
    for (const value of candidates) {
      const parsed = this.parseEpochLike(value);
      if (parsed) {
        return parsed;
      }
    }
    return 0;
  }

  private parseEpochLike(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value > 1_000_000_000_000 ? Math.floor(value / 1000) : Math.floor(value);
    }
    if (typeof value !== 'string' || !value.trim()) {
      return 0;
    }
    const trimmed = value.trim();
    const numeric = Number(trimmed);
    if (Number.isFinite(numeric)) {
      return numeric > 1_000_000_000_000 ? Math.floor(numeric / 1000) : Math.floor(numeric);
    }
    const date = new Date(trimmed);
    if (Number.isNaN(date.getTime())) {
      return 0;
    }
    return Math.floor(date.getTime() / 1000);
  }

  private parseTradeSide(row: Record<string, unknown>): 'BUY' | 'SELL' | null {
    const rawSide = this.pickString(row['side'], row['tradeSide'], row['action'])?.toUpperCase();
    if (rawSide === 'BUY' || rawSide === 'BID') {
      return 'BUY';
    }
    if (rawSide === 'SELL' || rawSide === 'ASK') {
      return 'SELL';
    }
    return null;
  }

  private parseTradeNumber(value: unknown): number {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value !== 'string' || !value.trim()) {
      return 0;
    }
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }

  private parseBooleanLike(value: unknown): boolean | null {
    if (typeof value === 'boolean') {
      return value;
    }
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value !== 0;
    }
    if (typeof value === 'string' && value.trim()) {
      const normalized = value.trim().toLowerCase();
      if (normalized === 'true' || normalized === '1' || normalized === 'yes') {
        return true;
      }
      if (normalized === 'false' || normalized === '0' || normalized === 'no') {
        return false;
      }
    }
    return null;
  }


  private normalizeSignalStrength(value: number): number {
    if (!Number.isFinite(value)) {
      return 0;
    }
    const safe = Math.max(0, Math.abs(value));
    if (safe > this.maxSignalStrength) {
      return this.maxSignalStrength;
    }
    return Number(safe.toFixed(4));
  }

  private pickString(...values: unknown[]): string | null {
    for (const value of values) {
      if (typeof value === 'string' && value.trim()) {
        return value.trim();
      }
      if (typeof value === 'number' && Number.isFinite(value)) {
        return String(value);
      }
    }
    return null;
  }

  private async normalizeTradeJob(
    job: TradeJob
  ): Promise<(Required<Pick<TradeJob, 'id' | 'txHash' | 'side' | 'price' | 'size' | 'walletId' | 'conditionId'>> & TradeJob) | null> {
    const conditionId = (job.conditionId || job.market || '').trim();
    if (!conditionId) {
      return null;
    }

    let resolvedWalletId = job.walletId;
    const walletAddress = job.walletAddress?.trim();
    if (!resolvedWalletId && walletAddress) {
      const wallet = await db.getWalletByAddress(walletAddress);
      if (wallet) {
        resolvedWalletId = wallet.id;
      }
    }
    if (!resolvedWalletId || resolvedWalletId <= 0) {
      return null;
    }

    const price = this.parseTradeNumber(job.price);
    const size = this.parseTradeNumber(job.size);
    if (!price || !size) {
      return null;
    }

    return {
      ...job,
      market: conditionId,
      conditionId,
      walletId: resolvedWalletId,
      walletAddress: walletAddress || job.walletAddress,
      price: String(price),
      size: String(size),
    };
  }

  private async maybeSyncOpenOrders(rollout: RuntimeRolloutSettings): Promise<void> {
    if (!rollout.rollout.orderSyncEnabled) {
      return;
    }

    const now = Date.now();
    if (now - this.lastOrderSyncAt < this.syncIntervalMs) {
      return;
    }
    this.lastOrderSyncAt = now;

    const openOrders = await db.getSyncableOrders(100);
    if (openOrders.length === 0) {
      return;
    }

    metricsCollector.incrementWorkerCounter('syncRuns');

    for (const order of openOrders) {
      if (!order.polymarket_order_id) {
        continue;
      }
      const synced = await orderExecutionService.syncOrderStatus(order.polymarket_order_id);
      if (!synced) {
        metricsCollector.incrementWorkerCounter('syncErrors');
      }
    }
  }

  private async handleExecuteFailure(job: ExecuteJob, errorMessage: string, errorContext?: unknown): Promise<void> {
    const classification = classifyError(errorMessage);
    const attempts = (job.attempts || 0) + 1;
    const retryJob: ExecuteJob = { ...job, attempts };

    await db.createExecutionLog(
      'EXECUTE_FAILED',
      job.marketId,
      null,
      'execute',
      attempts >= this.maxExecuteAttempts || !classification.retryable ? 'error' : 'pending',
      errorMessage,
      { executeJobId: job.id, attempts, apiError: errorContext || null, classification },
      false
    );

    if (!classification.retryable || attempts >= this.maxExecuteAttempts) {
      await redis.lpush('queue:execute:dlq', JSON.stringify(retryJob));
      logger.error('Execute job moved to DLQ', { executeJobId: job.id, attempts, errorMessage, retryable: classification.retryable });
      return;
    }

    await redis.lpush('queue:execute', JSON.stringify(retryJob));
    logger.warn('Execute job requeued', { executeJobId: job.id, attempts, errorMessage });
  }

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }
}

export const worker = new Worker();

async function main(): Promise<void> {
  try {
    logger.info('Starting worker process...');
    await redis.connect();
    await worker.start();
  } catch (error) {
    logger.error('Failed to start worker', { error });
    process.exit(1);
  }
}

process.on('SIGINT', async () => {
  logger.info('Worker shutting down...');
  await worker.stop();
  await redis.close();
  await db.close();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Worker shutting down...');
  await worker.stop();
  await redis.close();
  await db.close();
  process.exit(0);
});

if (isMainEntrypoint(import.meta.path)) {
  main();
}
