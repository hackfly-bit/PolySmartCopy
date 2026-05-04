import { logger } from '../../infrastructure/logging/index.js';
import { db } from '../../infrastructure/database/index.js';
import { metricsCollector } from '../../infrastructure/observability/metrics.js';
import { runtimeRolloutService } from '../../infrastructure/runtime/rollout-settings.js';
import type { Signal } from '../../types/database.js';

export interface FusionDecision {
  decision: 'EXECUTE' | 'SKIP' | 'ERROR';
  confidence: number;
  reason: string;
  suggestedSize?: number;
  suggestedPrice?: number;
}

export interface FusionRequest {
  marketId: string;
  conditionId?: string;
  tokenId?: string;
  signals: Signal[];
  walletScores: Record<number, number>;
}

interface VotingContext {
  uniqueWallets: number;
  buyWallets: number;
  sellWallets: number;
  buyWeight: number;
  sellWeight: number;
  totalStrength: number;
  consensusRatio: number;
  dominantSide: 'BUY' | 'SELL' | 'MIXED';
  votePassed: boolean;
  reason: string;
}

interface RiskCheckResult {
  passed: boolean;
  reason?: string;
  details?: Record<string, unknown>;
}

export class FusionEngineService {
  private readonly minUniqueWallets = 1;
  private readonly minConsensusRatio = 0.55;
  private readonly minTotalStrength = 0.01;

  async makeDecision(request: FusionRequest): Promise<FusionDecision> {
    const { marketId, signals, walletScores } = request;

    logger.info('Making fusion decision', { marketId, signalCount: signals.length });

    await db.createExecutionLog(
      'FUSION_STARTED',
      marketId,
      null,
      'fusion',
      'pending',
      null,
      { signalCount: signals.length },
      null
    );

    try {
      const voting = this.buildVotingContext(signals, walletScores);
      metricsCollector.incrementWorkerCounter('manualDecisions');
      if (!voting.votePassed) {
        await db.createExecutionLog(
          'FUSION_DECISION',
          marketId,
          null,
          'fusion',
          'success',
          `Voting skipped execution: ${voting.reason}`,
          { voting, signalCount: signals.length },
          false
        );

        return {
          decision: 'SKIP',
          confidence: 0,
          reason: `Voting rejected: ${voting.reason}`,
        };
      }

      const aggregatedScore = this.aggregateSignals(signals, walletScores);
      const normalizedScore = this.sigmoidNormalize(aggregatedScore);
      const rollout = await runtimeRolloutService.getSettings();
      const decisionMode = rollout.decisionMode;
      let aiScore = normalizedScore;
      let finalScore = normalizedScore;

      if (decisionMode === 'manual') {
        metricsCollector.incrementWorkerCounter('manualDecisions');
      } else if (decisionMode === 'llm') {
        aiScore = await this.getAIScore(marketId, normalizedScore);
        finalScore = aiScore;
      } else {
        metricsCollector.incrementWorkerCounter('manualDecisions');
        aiScore = await this.getAIScore(marketId, normalizedScore);
        finalScore = normalizedScore * 0.4 + aiScore * 0.6;
      }

      const { size, price } = await this.calculateOrderParams(request, finalScore);
      const riskPassed = await this.runRiskCheck(marketId, { score: finalScore, size, price });

      if (!riskPassed.passed) {
        logger.info('Risk check failed', {
          marketId,
          reason: riskPassed.reason,
          details: riskPassed.details,
        });

        await db.createExecutionLog(
          'RISK_REJECTED',
          marketId,
          null,
          'risk',
          'error',
          riskPassed.reason || 'Risk check failed',
          {
            finalScore,
            normalizedScore,
            aiScore,
            decisionMode,
            voting,
            suggestedSize: size,
            suggestedPrice: price,
            orderNotional: size * price,
            riskChecks: riskPassed,
          },
          false
        );

        return {
          decision: 'SKIP',
          confidence: normalizedScore,
          reason: riskPassed.reason || 'Risk check failed',
        };
      }

      await db.createExecutionLog(
        'FUSION_DECISION',
        marketId,
        null,
        'fusion',
        'success',
        'Order approved',
        {
          finalScore,
          normalizedScore,
          aiScore,
          voting,
          riskChecks: riskPassed,
          suggestedSize: size,
          suggestedPrice: price
        },
        true
      );

      return {
        decision: 'EXECUTE',
        confidence: finalScore,
        reason: 'Order approved by fusion engine',
        suggestedSize: size,
        suggestedPrice: price,
      };
    } catch (error) {
      const errorMsg = error instanceof Error ? error.message : String(error);

      await db.createExecutionLog(
        'FUSION_ERROR',
        marketId,
        null,
        'fusion',
        'error',
        errorMsg,
        null,
        false
      );

      return {
        decision: 'ERROR',
        confidence: 0,
        reason: errorMsg,
      };
    }
  }

  private aggregateSignals(signals: Signal[], walletScores: Record<number, number>): number {
    if (signals.length === 0) return 0;

    let weightedSum = 0;
    let totalWeight = 0;

    for (const signal of signals) {
      const walletWeight = walletScores[signal.wallet_id] || 1;
      const weight = signal.strength * walletWeight;
      weightedSum += signal.direction * weight;
      totalWeight += Math.abs(weight);
    }

    return totalWeight > 0 ? weightedSum / totalWeight : 0;
  }

  private sigmoidNormalize(score: number): number {
    return 1 / (1 + Math.exp(-score));
  }

  private buildVotingContext(signals: Signal[], walletScores: Record<number, number>): VotingContext {
    const walletSides = new Map<number, { buy: number; sell: number; strength: number }>();
    let totalStrength = 0;

    for (const signal of signals) {
      const walletId = signal.wallet_id;
      const stats = walletSides.get(walletId) || { buy: 0, sell: 0, strength: 0 };
      const absStrength = Math.abs(Number(signal.strength) || 0);
      totalStrength += absStrength;
      stats.strength += absStrength;
      if (signal.direction >= 0) {
        stats.buy += absStrength;
      } else {
        stats.sell += absStrength;
      }
      walletSides.set(walletId, stats);
    }

    const uniqueWallets = walletSides.size;
    let buyWallets = 0;
    let sellWallets = 0;
    let buyWeight = 0;
    let sellWeight = 0;

    for (const [walletId, stats] of walletSides.entries()) {
      const walletWeight = walletScores[walletId] || 1;
      if (stats.buy >= stats.sell) {
        buyWallets += 1;
        buyWeight += walletWeight;
      } else {
        sellWallets += 1;
        sellWeight += walletWeight;
      }
    }

    const totalWeight = buyWeight + sellWeight;
    const dominantWeight = Math.max(buyWeight, sellWeight);
    const consensusRatio = totalWeight > 0 ? dominantWeight / totalWeight : 0;
    const dominantSide =
      buyWallets === sellWallets && Math.abs(buyWeight - sellWeight) < Number.EPSILON
        ? 'MIXED'
        : buyWeight >= sellWeight
          ? 'BUY'
          : 'SELL';

    if (uniqueWallets < this.minUniqueWallets) {
      return {
        uniqueWallets,
        buyWallets,
        sellWallets,
        buyWeight,
        sellWeight,
        totalStrength,
        consensusRatio,
        dominantSide,
        votePassed: false,
        reason: `Not enough wallets (${uniqueWallets})`,
      };
    }

    if (totalStrength < this.minTotalStrength) {
      return {
        uniqueWallets,
        buyWallets,
        sellWallets,
        buyWeight,
        sellWeight,
        totalStrength,
        consensusRatio,
        dominantSide,
        votePassed: false,
        reason: `Total strength too low (${totalStrength.toFixed(4)})`,
      };
    }

    if (consensusRatio < this.minConsensusRatio) {
      return {
        uniqueWallets,
        buyWallets,
        sellWallets,
        buyWeight,
        sellWeight,
        totalStrength,
        consensusRatio,
        dominantSide,
        votePassed: false,
        reason: `Consensus below threshold (${consensusRatio.toFixed(2)})`,
      };
    }

    return {
      uniqueWallets,
      buyWallets,
      sellWallets,
      buyWeight,
      sellWeight,
      totalStrength,
      consensusRatio,
      dominantSide,
      votePassed: true,
      reason: 'Voting passed',
    };
  }

  private async getAIScore(marketId: string, normalizedScore: number): Promise<number> {
    await db.createExecutionLog(
      'LLM_DECISION_REQUESTED',
      marketId,
      null,
      'llm',
      'pending',
      null,
      { provider: 'stub', mode: 'manual-fallback-ready', normalizedScore },
      null
    );

    try {
      metricsCollector.incrementWorkerCounter('llmDecisions');
      await db.createExecutionLog(
        'LLM_DECISION_COMPLETED',
        marketId,
        null,
        'llm',
        'success',
        'Stub scorer used normalized score',
        { provider: 'stub', outputScore: normalizedScore },
        null
      );
      return normalizedScore;
    } catch (error) {
      const errorMessage = String(error);
      metricsCollector.incrementWorkerCounter('llmFallbacks');
      await db.createExecutionLog(
        'LLM_DECISION_FALLBACK',
        marketId,
        null,
        'llm',
        'error',
        errorMessage,
        { fallbackScore: normalizedScore },
        false
      );
      return normalizedScore;
    }
  }

  private async runRiskCheck(
    marketId: string,
    input: { score: number; size: number; price: number }
  ): Promise<RiskCheckResult> {
    try {
      const accounts = await db.getActivePolymarketAccounts();
      if (accounts.length === 0) {
        return {
          passed: false,
          reason: 'No active Polymarket accounts',
          details: {
            marketId,
            score: input.score,
            size: input.size,
            price: input.price,
          },
        };
      }

      const account = accounts[0];
      const orderNotional = input.size * input.price;
      const details = {
        marketId,
        score: input.score,
        size: input.size,
        price: input.price,
        orderNotional,
        accountId: account.id,
        accountSlug: account.account_slug,
        maxOrderSize: account.max_order_size,
        maxOrderSizeUsd: account.max_order_size_in_usd,
        maxExposureUsd: account.max_exposure_usd,
        lastBalanceUsd: account.last_balance_usd,
      };

      if (account.max_order_size && input.size > account.max_order_size) {
        return { passed: false, reason: 'Order size exceeds max_order_size', details };
      }

      if (account.max_order_size_in_usd && orderNotional > account.max_order_size_in_usd) {
        return { passed: false, reason: 'Order notional exceeds max_order_size_in_usd', details };
      }

      if (account.max_exposure_usd && orderNotional > account.max_exposure_usd) {
        return { passed: false, reason: 'Exposure limit exceeded', details };
      }

      return { passed: true, details };
    } catch (error) {
      return {
        passed: false,
        reason: `Risk check error: ${error}`,
        details: {
          marketId,
          score: input.score,
          size: input.size,
          price: input.price,
        },
      };
    }
  }

  private async calculateOrderParams(request: FusionRequest, score: number): Promise<{ size: number; price: number }> {
    const price = await this.resolveMarketPrice(request);
    const normalizedPrice = this.normalizePrice(price);
    const targetUsdValue = 1;
    const rawSize = targetUsdValue / normalizedPrice;
    const size = Number(rawSize.toFixed(8));

    return {
      size: size > 0 ? size : 1,
      price: normalizedPrice,
    };
  }

  private async resolveMarketPrice(request: FusionRequest): Promise<number> {
    const marketToken = request.tokenId
      ? await db.getMarketTokenByTokenId(request.tokenId)
      : request.conditionId
        ? await db.getMarketTokenByConditionId(request.conditionId, 'BUY')
        : null;

    const tokenTradePayload = this.asRecord(marketToken?.raw_payload)?.trade;
    const tokenTradeRecord = this.asRecord(tokenTradePayload);
    const tokenPrice = this.parsePriceLike(tokenTradeRecord?.price);
    if (tokenPrice) {
      return tokenPrice;
    }

    const conditionId = request.conditionId || request.marketId;
    const market = await db.getMarketByConditionId(conditionId);
    const marketPayload = this.asRecord(market?.raw_payload);
    const marketPrice = this.parsePriceLike(marketPayload?.price);
    if (marketPrice) {
      return marketPrice;
    }

    return 0.5;
  }

  private normalizePrice(price: number): number {
    if (!Number.isFinite(price) || price <= 0) {
      return 0.5;
    }
    if (price >= 1) {
      return 0.9999;
    }
    return Number(price.toFixed(4));
  }

  private parsePriceLike(value: unknown): number | null {
    if (typeof value === 'number' && Number.isFinite(value)) {
      return value;
    }
    if (typeof value === 'string' && value.trim()) {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  }

  private asRecord(value: unknown): Record<string, unknown> | null {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      return null;
    }
    return value as Record<string, unknown>;
  }
}

export const fusionEngineService = new FusionEngineService();
