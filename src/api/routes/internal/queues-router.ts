import { Router } from 'express';
import { getQueueStats, getQueueItems, purgeQueue, processQueueAction } from './queues.js';

export const queuesRouter = Router();

queuesRouter.get('/', getQueueStats);
queuesRouter.get('/:name', getQueueItems);
queuesRouter.delete('/:name', purgeQueue);
queuesRouter.post('/:name/action', processQueueAction);
