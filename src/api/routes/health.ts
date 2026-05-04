import type { Request, Response } from 'express';
import { db } from '../../infrastructure/database/index.js';
import { redis } from '../../infrastructure/redis/index.js';

export async function getHealth(req: Request, res: Response): Promise<void> {
  let dbOk = false;
  let redisOk = false;

  try {
    dbOk = await db.ping();
  } catch {
    dbOk = false;
  }

  try {
    redisOk = (await redis.ping()) === 'PONG';
  } catch {
    redisOk = false;
  }

  const isHealthy = dbOk && redisOk;
  res.status(isHealthy ? 200 : 503).json({
    status: isHealthy ? 'ok' : 'degraded',
    timestamp: Date.now(),
    checks: {
      database: dbOk ? 'up' : 'down',
      redis: redisOk ? 'up' : 'down',
    },
  });
}
