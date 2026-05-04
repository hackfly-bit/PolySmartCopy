import { Router } from 'express';
import { getMarketDetail, getMarketsSummary, getMarketWallets, syncMarketsCatalog } from './markets.js';

export const marketsRouter = Router();
marketsRouter.get('/', getMarketsSummary);
marketsRouter.post('/sync', syncMarketsCatalog);
marketsRouter.get('/:conditionId', getMarketDetail);
marketsRouter.get('/:conditionId/wallets', getMarketWallets);
