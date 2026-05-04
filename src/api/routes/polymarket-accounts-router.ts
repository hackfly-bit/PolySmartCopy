import { Router } from 'express';
import {
  createPolymarketAccount,
  deletePolymarketAccount,
  disableTrading,
  enableTrading,
  getPolymarketAccount,
  getRolloutSettings,
  healthPolymarketAccount,
  listPolymarketAccounts,
  refreshPolymarketAccountBalance,
  resetRolloutSettings,
  revokePolymarketAccount,
  rotatePolymarketAccount,
  selectActivePolymarketAccount,
  updateRolloutSettings,
  updatePolymarketAccount,
  validatePolymarketAccount,
} from './polymarket-accounts.js';

export const polymarketAccountsRouter = Router();

polymarketAccountsRouter.get('/accounts', listPolymarketAccounts);
polymarketAccountsRouter.post('/accounts', createPolymarketAccount);
polymarketAccountsRouter.get('/accounts/:account', getPolymarketAccount);
polymarketAccountsRouter.put('/accounts/:account', updatePolymarketAccount);
polymarketAccountsRouter.post('/accounts/:account/validate', validatePolymarketAccount);
polymarketAccountsRouter.post('/accounts/:account/rotate', rotatePolymarketAccount);
polymarketAccountsRouter.post('/accounts/:account/revoke', revokePolymarketAccount);
polymarketAccountsRouter.delete('/accounts/:account', deletePolymarketAccount);
polymarketAccountsRouter.post('/accounts/:account/enable-trading', enableTrading);
polymarketAccountsRouter.post('/accounts/:account/disable-trading', disableTrading);
polymarketAccountsRouter.get('/accounts/:account/health', healthPolymarketAccount);
polymarketAccountsRouter.post('/accounts/:account/refresh-balance', refreshPolymarketAccountBalance);
polymarketAccountsRouter.post('/select-account', selectActivePolymarketAccount);
polymarketAccountsRouter.get('/rollout', getRolloutSettings);
polymarketAccountsRouter.put('/rollout', updateRolloutSettings);
polymarketAccountsRouter.post('/rollout/reset', resetRolloutSettings);
