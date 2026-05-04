import { Wallet } from 'ethers';
import { createHmac } from 'crypto';
import { config } from '../../config/index.js';
import { logger } from '../logging/index.js';

export interface L1AuthHeaders {
  'POLY_ADDRESS': string;
  'POLY_SIGNATURE': string;
  'POLY_TIMESTAMP': string;
}

export interface L2AuthHeaders {
  'POLY-API-KEY': string;
  'POLY-API-SECRET': string;
  'POLY-API-PASSPHRASE': string;
  'POLY-TIMESTAMP': string;
  'POLY-SIGNATURE': string;
}

export class PolymarketAuthService {
  private wallet: Wallet | null = null;

  constructor() {
    if (config.WALLET_PRIVATE_KEY) {
      this.wallet = new Wallet(config.WALLET_PRIVATE_KEY);
    }
  }

  async buildL1Headers(
    method: string,
    path: string,
    body: string = ''
  ): Promise<L1AuthHeaders> {
    if (!this.wallet) {
      throw new Error('Wallet not configured for L1 auth');
    }

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const message = `${timestamp}${method}${path}${body}`;
    const signature = await this.wallet.signMessage(message);

    return {
      'POLY_ADDRESS': this.wallet.address,
      'POLY_SIGNATURE': signature,
      'POLY_TIMESTAMP': timestamp,
    };
  }

  buildL2Headers(
    method: string,
    path: string,
    body: string = ''
  ): L2AuthHeaders {
    const apiKey = config.POLYMARKET_API_KEY;
    const apiSecret = config.POLYMARKET_API_SECRET;
    const apiPassphrase = '';

    if (!apiKey || !apiSecret) {
      throw new Error('API credentials not configured for L2 auth');
    }

    const timestamp = Math.floor(Date.now() / 1000).toString();
    const message = `${timestamp}${method}${path}${body}`;

    const signature = createHmac('sha256', apiSecret)
      .update(message)
      .digest('hex');

    return {
      'POLY-API-KEY': apiKey,
      'POLY-API-SECRET': apiSecret,
      'POLY-API-PASSPHRASE': apiPassphrase,
      'POLY-TIMESTAMP': timestamp,
      'POLY-SIGNATURE': signature,
    };
  }

  async signOrder(orderPayload: Record<string, any>): Promise<string> {
    if (!this.wallet) {
      throw new Error('Wallet not configured for signing');
    }

    const domain = {
      name: 'Polymarket',
      version: '1',
      chainId: parseInt(config.POLYMARKET_CHAIN_ID, 10),
      verifyingContract: '0x4bFb41d5B3570DeFd03C39a9A4D8dE6Bd8B8982E',
    };

    const types = {
      Order: [
        { name: 'maker', type: 'address' },
        { name: 'taker', type: 'address' },
        { name: 'tokenID', type: 'uint256' },
        { name: 'makerAmount', type: 'uint256' },
        { name: 'takerAmount', type: 'uint256' },
        { name: 'side', type: 'uint8' },
        { name: 'orderType', type: 'uint8' },
        { name: 'expiration', type: 'uint256' },
        { name: 'salt', type: 'uint256' },
      ],
    };

    const value = {
      maker: orderPayload.maker || this.wallet.address,
      taker: orderPayload.taker || '0x0000000000000000000000000000000000000000',
      tokenID: orderPayload.tokenID,
      makerAmount: orderPayload.makerAmount,
      takerAmount: orderPayload.takerAmount,
      side: orderPayload.side,
      orderType: orderPayload.orderType,
      expiration: orderPayload.expiration || Math.floor(Date.now() / 1000) + 86400,
      salt: orderPayload.salt || Math.floor(Math.random() * 1000000),
    };

    try {
      const signature = await (this.wallet as any)._signTypedData(domain, types, value);
      logger.debug('Order signed', { address: this.wallet.address });
      return signature;
    } catch (error) {
      logger.error('Failed to sign order', { error });
      throw error;
    }
  }

  getAddress(): string | null {
    return this.wallet?.address || null;
  }

  isConfigured(): boolean {
    return this.wallet !== null && config.POLYMARKET_API_KEY !== undefined;
  }
}

export const polymarketAuthService = new PolymarketAuthService();