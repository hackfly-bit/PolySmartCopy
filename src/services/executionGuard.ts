import { logger } from '../infrastructure/logging/index.js';
import { db } from '../infrastructure/database/index.js';
import { polymarketAdapter } from '../infrastructure/polymarket/client.js';

export interface ValidationResult {
  isValid: boolean;
  reason?: string;
  retryable: boolean;
}

export interface ExecutionInput {
  marketId: string;
  conditionId: string;
  tokenId: string;
  side: 'BUY' | 'SELL';
  price: number;
  size: number;
}

// In-memory cache for valid token IDs with 30s TTL
const tokenValidationCache = new Map<string, number>();
const CACHE_TTL_MS = 30 * 1000;

export async function validateExecution(input: ExecutionInput): Promise<ValidationResult> {
  const { marketId, conditionId, tokenId, side, price, size } = input;
  const notional = price * size;

  try {
    // 1. Market Validation (from DB)
    const market = await db.getMarketByConditionId(conditionId);
    if (!market) {
      return { isValid: false, reason: 'Market not found in database', retryable: false };
    }
    
    if (market.closed) {
      return { isValid: false, reason: 'Market closed', retryable: false };
    }
    
    if (!market.active) {
      return { isValid: false, reason: 'Market inactive', retryable: false };
    }

    // 2. Order Size Validation
    const minTickSize = market.minimum_tick_size || 0.01;
    // Per-market configurable min size: default $1, fallback $5 if tick size suggests a larger market
    const DEFAULT_MIN_NOTIONAL = 1.00;
    const FALLBACK_MIN_NOTIONAL = 5.00;
    const minNotional = minTickSize >= 0.1 ? FALLBACK_MIN_NOTIONAL : DEFAULT_MIN_NOTIONAL;
    if (notional < minNotional) {
      return { 
        isValid: false, 
        reason: `Invalid amount: notional value ($${notional.toFixed(4)}) is below minimum ($${minNotional.toFixed(2)})`, 
        retryable: false 
      };
    }

    // Check size against tick size (basic check, often must be multiple of tick)
    if (size <= 0) {
      return { isValid: false, reason: 'Invalid amount: size must be greater than 0', retryable: false };
    }

    // 3. Orderbook Validation (with Caching)
    const now = Date.now();
    const cachedAt = tokenValidationCache.get(tokenId);
    
    if (cachedAt && now - cachedAt < CACHE_TTL_MS) {
      logger.debug('Token validation cache hit', { tokenId });
      return { isValid: true, retryable: true };
    }

    // Fetch orderbook to ensure the token actually exists and is tradable
    try {
      await polymarketAdapter.getOrderBook(tokenId);
      // If it succeeds, the orderbook exists
      tokenValidationCache.set(tokenId, now);
      return { isValid: true, retryable: true };
    } catch (apiError) {
      const errorStr = String(apiError).toLowerCase();
      if (errorStr.includes('404') || errorStr.includes('not found') || errorStr.includes('orderbook does not exist')) {
        return { isValid: false, reason: 'Orderbook does not exist', retryable: false };
      }
      
      // If it's a timeout or network error, it's retryable
      return { isValid: false, reason: `Failed to fetch orderbook: ${apiError}`, retryable: true };
    }

  } catch (error) {
    logger.error('Error during execution validation', { input, error });
    return { 
      isValid: false, 
      reason: `Validation layer exception: ${error}`, 
      retryable: true 
    };
  }
}
