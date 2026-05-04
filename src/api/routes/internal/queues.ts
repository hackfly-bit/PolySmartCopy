import type { Request, Response } from 'express';
import { redis } from '../../../infrastructure/redis/index.js';
import { logger } from '../../../infrastructure/logging/index.js';

const KNOWN_QUEUES = [
  'queue:trades',
  'queue:fusion',
  'queue:execute',
  'dlq:trades',
  'dlq:fusion',
  'dlq:execute',
];

export async function getQueueStats(req: Request, res: Response): Promise<void> {
  try {
    const lengths = await redis.getListLengths(KNOWN_QUEUES);
    const data = Object.entries(lengths).map(([name, size]) => ({ name, size }));
    res.json({ data });
  } catch (error) {
    logger.error('Failed to get queue stats', { error });
    res.status(500).json({ error: 'Failed to fetch queue stats' });
  }
}

export async function getQueueItems(req: Request, res: Response): Promise<void> {
  try {
    const queueName = req.params.name;
    if (!KNOWN_QUEUES.includes(queueName)) {
      res.status(400).json({ error: 'Invalid queue name' });
      return;
    }

    const itemsStr = await redis.lrange(queueName, 0, 99);
    const items = itemsStr.map((item, index) => {
      try {
        return { index, data: JSON.parse(item), raw: item };
      } catch {
        return { index, raw: item };
      }
    });

    res.json({ data: items });
  } catch (error) {
    logger.error(`Failed to get items for queue ${req.params.name}`, { error });
    res.status(500).json({ error: 'Failed to fetch queue items' });
  }
}

export async function purgeQueue(req: Request, res: Response): Promise<void> {
  try {
    const queueName = req.params.name;
    if (!KNOWN_QUEUES.includes(queueName)) {
      res.status(400).json({ error: 'Invalid queue name' });
      return;
    }

    await redis.del(queueName);
    logger.info(`Purged queue ${queueName}`);
    res.json({ success: true, message: `Queue ${queueName} purged successfully` });
  } catch (error) {
    logger.error(`Failed to purge queue ${req.params.name}`, { error });
    res.status(500).json({ error: 'Failed to purge queue' });
  }
}

export async function processQueueAction(req: Request, res: Response): Promise<void> {
  try {
    const queueName = req.params.name;
    const { action, rawItem } = req.body;

    if (!KNOWN_QUEUES.includes(queueName)) {
      res.status(400).json({ error: 'Invalid queue name' });
      return;
    }

    if (!rawItem || typeof rawItem !== 'string') {
      res.status(400).json({ error: 'rawItem is required and must be a string' });
      return;
    }

    if (action === 'delete') {
      const count = await redis.lrem(queueName, 1, rawItem);
      if (count > 0) {
        logger.info(`Deleted item from ${queueName}`);
        res.json({ success: true, message: 'Item deleted successfully' });
      } else {
        res.status(404).json({ error: 'Item not found in queue' });
      }
      return;
    }

    if (action === 'requeue') {
      if (!queueName.startsWith('dlq:')) {
        res.status(400).json({ error: 'Requeue is only supported for DLQs' });
        return;
      }
      const targetQueue = queueName.replace('dlq:', 'queue:');
      
      const count = await redis.lrem(queueName, 1, rawItem);
      if (count > 0) {
        await redis.lpush(targetQueue, rawItem);
        logger.info(`Requeued item from ${queueName} to ${targetQueue}`);
        res.json({ success: true, message: 'Item requeued successfully' });
      } else {
        res.status(404).json({ error: 'Item not found in DLQ' });
      }
      return;
    }

    res.status(400).json({ error: 'Invalid action' });
  } catch (error) {
    logger.error(`Failed to process action for queue ${req.params.name}`, { error });
    res.status(500).json({ error: 'Failed to process queue action' });
  }
}
