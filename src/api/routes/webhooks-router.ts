import { Router } from 'express';
import { handlePolymarketWebhook } from './webhooks.js';

export const webhooksRouter = Router();
webhooksRouter.post('/polymarket', handlePolymarketWebhook);