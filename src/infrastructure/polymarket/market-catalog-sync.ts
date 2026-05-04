import { db } from '../database/index.js';
import { polymarketAdapter } from './client.js';

export interface MarketCatalogSyncResult {
  fetchedMarkets: number;
  syncedMarkets: number;
  syncedTokens: number;
  skippedMarkets: number;
}

export async function syncMarketCatalog(conditionId?: string): Promise<MarketCatalogSyncResult> {
  const payload = await polymarketAdapter.getMarkets(conditionId);
  const marketRows = extractMarketsPayload(payload);
  if (marketRows.length === 0) {
    return {
      fetchedMarkets: 0,
      syncedMarkets: 0,
      syncedTokens: 0,
      skippedMarkets: 0,
    };
  }

  let syncedMarkets = 0;
  let syncedTokens = 0;
  let skippedMarkets = 0;

  for (const row of marketRows) {
    const resolvedConditionId = pickString(
      row['conditionId'],
      row['condition_id'],
      row['market'],
      row['marketId'],
      row['market_id'],
      row['id']
    );
    if (!resolvedConditionId) {
      skippedMarkets += 1;
      continue;
    }

    const market = await db.ensureObservedMarket({
      conditionId: resolvedConditionId,
      slug: pickString(row['slug']) || null,
      title: pickString(row['title']) || null,
      question: pickString(row['question']) || null,
      description: pickString(row['description']) || null,
      category: pickString(row['category']) || null,
      active: parseBooleanLike(row['active']),
      closed: parseBooleanLike(row['closed']),
      minimumTickSize: parseNumberLike(row['minimumTickSize'] ?? row['minimum_tick_size']) || null,
      negRisk: parseBooleanLike(row['negRisk'] ?? row['neg_risk']),
      rawPayload: {
        source: conditionId ? 'market-catalog-manual' : 'market-catalog-worker',
        market: row,
      },
    });
    if (!market) {
      skippedMarkets += 1;
      continue;
    }
    syncedMarkets += 1;

    const tokenRows = extractMarketTokenRows(row);
    for (const [index, token] of tokenRows.entries()) {
      const tokenId = pickString(token['tokenId'], token['token_id'], token['id'], token['asset_id'], token['assetId']);
      if (!tokenId) {
        continue;
      }
      const outcome = pickString(token['outcome'], token['name'], token['title']) || null;
      const isYes = resolveIsYesToken(token, index, outcome);
      const stored = await db.ensureObservedMarketToken(
        resolvedConditionId,
        tokenId,
        isYes ? 'BUY' : 'SELL',
        {
          source: conditionId ? 'market-catalog-manual' : 'market-catalog-worker',
          conditionId: resolvedConditionId,
          token,
        },
        outcome
      );
      if (stored) {
        syncedTokens += 1;
      }
    }
  }

  return {
    fetchedMarkets: marketRows.length,
    syncedMarkets,
    syncedTokens,
    skippedMarkets,
  };
}

function extractMarketsPayload(payload: unknown): Array<Record<string, unknown>> {
  if (Array.isArray(payload)) {
    return payload.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
  }
  if (typeof payload !== 'object' || payload === null) {
    return [];
  }
  const root = payload as Record<string, unknown>;
  const candidates = [root['data'], root['markets'], root['results']];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
    }
  }
  return [];
}

function extractMarketTokenRows(market: Record<string, unknown>): Array<Record<string, unknown>> {
  const candidates = [market['tokens'], market['outcomes'], market['outcomeTokens'], market['outcome_tokens']];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate.filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null);
    }
  }
  return [];
}

function parseBooleanLike(value: unknown): boolean | null {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value !== 0;
  }
  if (typeof value === 'string' && value.trim()) {
    const normalized = value.trim().toLowerCase();
    if (normalized === 'true' || normalized === '1' || normalized === 'yes') return true;
    if (normalized === 'false' || normalized === '0' || normalized === 'no') return false;
  }
  return null;
}

function parseNumberLike(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function resolveIsYesToken(token: Record<string, unknown>, index: number, outcome: string | null): boolean {
  const explicit = parseBooleanLike(token['isYes'] ?? token['is_yes']);
  if (explicit !== null) {
    return explicit;
  }
  const normalizedOutcome = (outcome || '').trim().toLowerCase();
  if (normalizedOutcome === 'yes' || normalizedOutcome === 'long' || normalizedOutcome === 'buy') return true;
  if (normalizedOutcome === 'no' || normalizedOutcome === 'short' || normalizedOutcome === 'sell') return false;
  return index === 0;
}

function pickString(...values: unknown[]): string | null {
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
