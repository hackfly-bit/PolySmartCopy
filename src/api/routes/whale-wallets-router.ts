import { Router } from 'express';
import {
  createWhaleWallet,
  deleteWhaleWallet,
  getWhaleWallet,
  listWhaleWallets,
  refreshWhaleWallet,
  updateWhaleWallet,
} from './whale-wallets.js';

export const whaleWalletsRouter = Router();

whaleWalletsRouter.get('/wallets', listWhaleWallets);
whaleWalletsRouter.post('/wallets', createWhaleWallet);
whaleWalletsRouter.get('/wallets/:id', getWhaleWallet);
whaleWalletsRouter.put('/wallets/:id', updateWhaleWallet);
whaleWalletsRouter.delete('/wallets/:id', deleteWhaleWallet);
whaleWalletsRouter.post('/wallets/:id/refresh', refreshWhaleWallet);
