import { ClobClient, ClobClientOptions, Side } from '@polymarket/clob-client-v2';
import { Wallet } from 'ethers';
import { config } from '../../config/index.js';
import { logger } from '../logging/index.js';
import { db } from '../database/index.js';

let clobClientInstance: ClobClient | null = null;
let clobClientInitPromise: Promise<ClobClient> | null = null;

export function resetClobClient(): void {
  clobClientInstance = null;
  clobClientInitPromise = null;
}

export async function getClobClient(): Promise<ClobClient> {
  if (clobClientInstance) {
    return clobClientInstance;
  }
  if (clobClientInitPromise) {
    return clobClientInitPromise;
  }

  clobClientInitPromise = (async () => {
    const chainId = parseInt(config.POLYMARKET_CHAIN_ID, 10);

    const wallet = config.WALLET_PRIVATE_KEY
      ? new Wallet(config.WALLET_PRIVATE_KEY)
      : undefined;
    if (!wallet) {
      throw new Error('WALLET_PRIVATE_KEY belum diset (dibutuhkan untuk signer).');
    }

    const accountResult = await db.query<{
      id: number;
      account_slug: string;
      api_key: string | null;
      api_secret: string | null;
      api_passphrase: string | null;
      signature_type: number | null;
      funder_address: string | null;
      credential_status: string | null;
    }>(
      `SELECT id, account_slug, api_key, api_secret, api_passphrase, signature_type, funder_address, credential_status
       FROM polymarket_accounts
       WHERE is_active = true
         AND api_key IS NOT NULL
         AND api_secret IS NOT NULL
       ORDER BY (CASE WHEN credential_status = 'valid' THEN 0 ELSE 1 END) ASC, priority ASC, id ASC
       LIMIT 1`
    );
    const account = accountResult.rows[0] || null;
    if (!account || !account.api_key || !account.api_secret) {
      throw new Error('Polymarket account aktif belum memiliki API key/secret di database.');
    }

    const resolvedSignatureType = account.signature_type !== null ? account.signature_type : 1;

    const options: ClobClientOptions = {
      host: config.POLYMARKET_HOST,
      chain: chainId,
      signatureType: resolvedSignatureType,
      signer: wallet,
      creds: {
        key: account.api_key,
        secret: account.api_secret,
        passphrase: account.api_passphrase ?? '',
      },
    };

    if (account.funder_address) {
      (options as any).funderAddress = account.funder_address;
    }

    clobClientInstance = new ClobClient(options);
    logger.info('Polymarket CLOB Client initialized', {
      host: config.POLYMARKET_HOST,
      chainId,
      accountId: account.id,
      accountSlug: account.account_slug,
      signatureType: options.signatureType,
      credentialStatus: account.credential_status,
      apiKeyPreview: `${account.api_key.slice(0, 8)}...`,
    });
    clobClientInitPromise = null;
    return clobClientInstance;
  })();

  return clobClientInitPromise;
}

export interface MarketOrder {
  tokenID: string;
  side: Side;
  size: number;
  price: number;
}

export interface OrderResponse {
  success: boolean;
  orderId?: string;
  error?: string;
}

export class PolymarketAdapter {
  async getMarkets(market?: string): Promise<any> {
    try {
      const client = await getClobClient();
      logger.debug('Fetching markets', { market });
      const markets = await client.getMarkets(market);
      return markets;
    } catch (error) {
      logger.error('Error fetching markets', { error });
      throw error;
    }
  }

  async getOrderBook(tokenId: string): Promise<any> {
    try {
      const client = await getClobClient();
      logger.debug('Fetching orderbook', { tokenId });
      const orderbook = await client.getOrderBook(tokenId);
      return orderbook;
    } catch (error) {
      logger.error('Error fetching orderbook', { tokenId, error });
      throw error;
    }
  }

  async getOrder(orderId: string): Promise<any> {
    try {
      const client = await getClobClient();
      logger.debug('Fetching order', { orderId });
      const order = await client.getOrder(orderId);
      return order;
    } catch (error) {
      logger.error('Error fetching order', { orderId, error });
      throw error;
    }
  }

  async getTrades(params?: any): Promise<any[]> {
    try {
      const client = await getClobClient();
      logger.debug('Fetching trades', { params });
      const trades = await client.getTrades(params);
      return trades;
    } catch (error) {
      logger.error('Error fetching trades', { error });
      throw error;
    }
  }

  async createOrder(order: MarketOrder): Promise<OrderResponse> {
    try {
      const client = await getClobClient();
      logger.info('Creating order', { tokenID: order.tokenID, side: order.side, size: order.size, price: order.price });
      const result = await client.createOrder(order);
      logger.info('Order created', { result });
      return { success: true, orderId: String(result.orderID) };
    } catch (error) {
      logger.error('Error creating order', { order, error });
      return { success: false, error: String(error) };
    }
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    try {
      const client = await getClobClient();
      logger.info('Cancelling order', { orderId });
      const result = await client.cancelOrder({ orderID: orderId });
      logger.info('Order cancelled', { orderId, result });
      return result.success;
    } catch (error) {
      logger.error('Error cancelling order', { orderId, error });
      return false;
    }
  }

  async cancelOrders(orderIds: string[]): Promise<boolean> {
    try {
      const client = await getClobClient();
      logger.info('Cancelling orders', { orderIds });
      const result = await client.cancelOrders(orderIds);
      logger.info('Orders cancelled', { result });
      return result.success;
    } catch (error) {
      logger.error('Error cancelling orders', { orderIds, error });
      return false;
    }
  }

  async getServerTime(): Promise<number> {
    try {
      const client = await getClobClient();
      const time = await client.getServerTime();
      return time;
    } catch (error) {
      logger.error('Error fetching server time', { error });
      throw error;
    }
  }
}

export const polymarketAdapter = new PolymarketAdapter();
