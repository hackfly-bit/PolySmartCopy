import { Router } from 'express';
import { getCutoverSummary } from './cutover-summary.js';

export const cutoverSummaryRouter = Router();
cutoverSummaryRouter.get('/', getCutoverSummary);
