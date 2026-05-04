import { Router } from 'express';
import { getHealth } from './health.js';

export const healthRouter = Router();
healthRouter.get('/', getHealth);
healthRouter.get('/ready', getHealth);
