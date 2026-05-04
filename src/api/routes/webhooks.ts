import { Request, Response } from 'express';
import { z } from 'zod';
import { v4 as uuidv4 } from 'uuid';
import { logger } from '../../infrastructure/logging/index.js';
import { redis } from '../../infrastructure/redis/index.js';
import { db } from '../../infrastructure/database/index.js';

const webhookPayloadSchema = z.object({
  txHash: z.string(),
  logIndex: z.string(),
  market: z.string(),
  conditionId: z.string().optional(),
  side: z.enum(['BUY', 'SELL']),
  size: z.string(),
  price: z.string(),
  timestamp: z.number(),
  tokenId: z.string().optional(),
  outcome: z.string().optional(),
  slug: z.string().optional(),
  title: z.string().optional(),
  question: z.string().optional(),
  description: z.string().optional(),
  category: z.string().optional(),
  active: z.boolean().optional(),
  closed: z.boolean().optional(),
  minimumTickSize: z.coerce.number().positive().optional(),
  negRisk: z.boolean().optional(),
});

export async function handlePolymarketWebhook(req: Request, res: Response): Promise<void> {
  const payload = req.body;

  const parseResult = webhookPayloadSchema.safeParse(payload);
  if (!parseResult.success) {
    logger.warn('Invalid webhook payload', { errors: parseResult.error.flatten() });
    res.status(400).json({ error: 'Invalid payload', details: parseResult.error.flatten() });
    return;
  }

  const {
    txHash,
    logIndex,
    market,
    conditionId: payloadConditionId,
    side,
    size,
    price,
    timestamp,
    tokenId,
    outcome,
    slug,
    title,
    question,
    description,
    category,
    active,
    closed,
    minimumTickSize,
    negRisk,
  } = parseResult.data;
  const conditionId = payloadConditionId || market;

  const dedupeKey = `dedupe:${txHash}:${logIndex}`;
  const isDuplicate = await redis.exists(dedupeKey);
  if (isDuplicate) {
    logger.info('Duplicate webhook ignored', { txHash, logIndex });
    res.status(200).json({ status: 'duplicate' });
    return;
  }

  await redis.set(dedupeKey, JSON.stringify({ timestamp }), 86400);

  logger.info('Webhook received', {
    correlationId: req.correlationId,
    txHash,
    logIndex,
    market,
    side,
    size,
    price,
  });

  try {
    await db.createExecutionLog(
      'WEBHOOK_RECEIVED',
      conditionId,
      null,
      'webhook',
      'success',
      null,
      { correlationId: req.correlationId, txHash, logIndex, side, size, price, tokenId, outcome },
      null
    );

    await db.ensureObservedMarket({
      conditionId,
      slug,
      title,
      question,
      description,
      category,
      active,
      closed,
      minimumTickSize,
      negRisk,
      rawPayload: {
        source: 'webhook',
        txHash,
        logIndex,
        market,
        conditionId,
        side,
        size,
        price,
        timestamp,
        tokenId: tokenId || null,
        outcome: outcome || null,
      },
    });

    if (tokenId) {
      await db.ensureObservedMarketToken(
        conditionId,
        tokenId,
        side,
        {
          source: 'webhook',
          txHash,
          logIndex,
          market,
          conditionId,
          side,
          size,
          price,
          timestamp,
          tokenId,
          outcome: outcome || null,
        },
        outcome
      );
    }

    const job = {
      id: uuidv4(),
      txHash,
      logIndex,
      market,
      conditionId,
      side,
      size,
      price,
      timestamp,
      tokenId,
      outcome,
      source: 'webhook' as const,
    };

    await redis.lpush('queue:trades', JSON.stringify(job));

    logger.info('Job enqueued', { correlationId: req.correlationId, jobId: job.id, market });

    res.status(202).json({ status: 'accepted', jobId: job.id });
  } catch (error) {
    logger.error('Error processing webhook', { correlationId: req.correlationId, error, txHash });

    await db.createExecutionLog(
      'WEBHOOK_ERROR',
      conditionId,
      null,
      'webhook',
      'error',
      String(error),
      { txHash, logIndex },
      false
    );

    res.status(500).json({ error: 'Internal server error' });
  }
}
