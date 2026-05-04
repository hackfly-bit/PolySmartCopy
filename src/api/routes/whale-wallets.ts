import type { Request, Response } from 'express';
import { z } from 'zod';
import { db } from '../../infrastructure/database/index.js';
import { logger } from '../../infrastructure/logging/index.js';

const createWalletSchema = z.object({
  address: z.string().min(4),
  name: z.string().min(1),
  weight: z.number().optional(),
  winRate: z.number().optional(),
  roi: z.number().optional(),
  pnl: z.number().optional(),
  lastActive: z.string().datetime().nullable().optional(),
});

const updateWalletSchema = z.object({
  address: z.string().min(4).optional(),
  name: z.string().min(1).optional(),
  weight: z.number().optional(),
  winRate: z.number().optional(),
  roi: z.number().optional(),
  pnl: z.number().optional(),
  lastActive: z.string().datetime().nullable().optional(),
});

interface PolymarketPositionRow {
  cashPnl?: number | string | null;
  realizedPnl?: number | string | null;
}

interface PolymarketTradeRow {
  timestamp?: string | null;
  time?: string | null;
  createdAt?: string | null;
  lastUpdate?: string | null;
  matchedTime?: string | null;
  transactionDate?: string | null;
}

function parseNumberLike(value: unknown): number {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
  if (typeof value === 'string') {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : 0;
  }
  return 0;
}

function parseDateLike(value: unknown): Date | null {
  if (typeof value === 'number' && Number.isFinite(value)) {
    const millis = value > 1_000_000_000_000 ? value : value * 1000;
    const date = new Date(millis);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  if (typeof value !== 'string' || !value.trim()) return null;
  const trimmed = value.trim();
  const numeric = Number(trimmed);
  if (Number.isFinite(numeric) && trimmed !== '') {
    const millis = numeric > 1_000_000_000_000 ? numeric : numeric * 1000;
    const numericDate = new Date(millis);
    if (!Number.isNaN(numericDate.getTime())) return numericDate;
  }
  const date = new Date(trimmed);
  return Number.isNaN(date.getTime()) ? null : date;
}

async function getPolymarketWalletStats(address: string): Promise<{ pnl: number; lastActive: Date | null }> {
  const normalizedAddress = address.trim();
  const encodedAddress = encodeURIComponent(normalizedAddress);
  const baseUrl = 'https://data-api.polymarket.com';
  const positionsUrl = `${baseUrl}/positions?user=${encodedAddress}&sizeThreshold=0&limit=500`;
  const tradesUrl = `${baseUrl}/trades?user=${encodedAddress}&limit=100`;

  logger.info('Requesting whale wallet stats from Polymarket', {
    address: normalizedAddress,
    positionsUrl,
    tradesUrl,
  });

  const [positionsResponse, tradesResponse] = await Promise.all([
    fetch(positionsUrl, {
      headers: { Accept: 'application/json' },
    }),
    fetch(tradesUrl, {
      headers: { Accept: 'application/json' },
    }),
  ]);

  logger.info('Polymarket whale wallet response status', {
    address: normalizedAddress,
    positionsStatus: positionsResponse.status,
    tradesStatus: tradesResponse.status,
    positionsOk: positionsResponse.ok,
    tradesOk: tradesResponse.ok,
  });

  if (!positionsResponse.ok) {
    throw new Error(`Polymarket positions request failed (${positionsResponse.status})`);
  }
  if (!tradesResponse.ok) {
    throw new Error(`Polymarket trades request failed (${tradesResponse.status})`);
  }

  const positionsPayload = (await positionsResponse.json()) as unknown;
  const tradesPayload = (await tradesResponse.json()) as unknown;

  const positions = Array.isArray(positionsPayload) ? (positionsPayload as PolymarketPositionRow[]) : [];
  const trades = Array.isArray(tradesPayload) ? (tradesPayload as PolymarketTradeRow[]) : [];

  const pnl = positions.reduce((sum, row) => {
    const cashPnl = parseNumberLike(row.cashPnl);
    const realizedPnl = parseNumberLike(row.realizedPnl);
    return sum + cashPnl + realizedPnl;
  }, 0);

  const tradeDates = trades
    .map((trade) =>
      parseDateLike(trade.timestamp) ||
      parseDateLike(trade.time) ||
      parseDateLike(trade.createdAt) ||
      parseDateLike(trade.lastUpdate) ||
      parseDateLike(trade.matchedTime) ||
      parseDateLike(trade.transactionDate)
    )
    .filter((value): value is Date => value instanceof Date);

  const lastActive =
    tradeDates.length > 0
      ? new Date(Math.max(...tradeDates.map((value) => value.getTime())))
      : null;

  logger.info('Computed whale wallet stats from Polymarket', {
    address: normalizedAddress,
    positionsCount: positions.length,
    tradesCount: trades.length,
    pnl,
    lastActive: lastActive ? lastActive.toISOString() : null,
  });

  return { pnl, lastActive };
}

function parseWalletId(req: Request, res: Response): number | null {
  const id = Number.parseInt(req.params.id, 10);
  if (!Number.isFinite(id) || id <= 0) {
    res.status(400).json({ error: 'Invalid wallet id' });
    return null;
  }
  return id;
}

export async function listWhaleWallets(req: Request, res: Response): Promise<void> {
  const wallets = await db.listWallets();
  res.json({ data: wallets });
}

export async function getWhaleWallet(req: Request, res: Response): Promise<void> {
  const id = parseWalletId(req, res);
  if (!id) return;

  const wallet = await db.getWalletById(id);
  if (!wallet) {
    res.status(404).json({ error: 'Wallet not found' });
    return;
  }
  res.json({ data: wallet });
}

export async function createWhaleWallet(req: Request, res: Response): Promise<void> {
  const parsed = createWalletSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }

  const created = await db.createWallet({
    address: parsed.data.address.trim(),
    name: parsed.data.name.trim(),
    weight: parsed.data.weight ?? 1,
    win_rate: parsed.data.winRate ?? 0,
    roi: parsed.data.roi ?? 0,
    pnl: parsed.data.pnl ?? 0,
    last_active: parsed.data.lastActive ? new Date(parsed.data.lastActive) : null,
  });

  res.status(201).json({ data: created });
}

export async function updateWhaleWallet(req: Request, res: Response): Promise<void> {
  const id = parseWalletId(req, res);
  if (!id) return;

  const parsed = updateWalletSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload', details: parsed.error.flatten() });
    return;
  }

  const updated = await db.updateWalletById(id, {
    address: parsed.data.address?.trim(),
    name: parsed.data.name?.trim(),
    weight: parsed.data.weight,
    win_rate: parsed.data.winRate,
    roi: parsed.data.roi,
    pnl: parsed.data.pnl,
    last_active: parsed.data.lastActive ? new Date(parsed.data.lastActive) : parsed.data.lastActive === null ? null : undefined,
  });

  if (!updated) {
    res.status(404).json({ error: 'Wallet not found' });
    return;
  }
  res.json({ data: updated });
}

export async function deleteWhaleWallet(req: Request, res: Response): Promise<void> {
  const id = parseWalletId(req, res);
  if (!id) return;

  const deleted = await db.deleteWalletById(id);
  if (!deleted) {
    res.status(404).json({ error: 'Wallet not found' });
    return;
  }
  res.json({ success: true });
}

export async function refreshWhaleWallet(req: Request, res: Response): Promise<void> {
  const id = parseWalletId(req, res);
  if (!id) return;

  const wallet = await db.getWalletById(id);
  if (!wallet) {
    res.status(404).json({ error: 'Wallet not found' });
    return;
  }

  try {
    const stats = await getPolymarketWalletStats(wallet.address);
    const updated = await db.updateWalletById(wallet.id, {
      pnl: stats.pnl,
      last_active: stats.lastActive,
    });

    res.json({
      data: updated,
      source: 'polymarket',
      pnl: stats.pnl,
      lastActive: stats.lastActive ? stats.lastActive.toISOString() : null,
    });
  } catch (error) {
    const errorMessage = error instanceof Error ? error.message : String(error);
    logger.error('Failed to refresh whale wallet from Polymarket', {
      walletId: wallet.id,
      address: wallet.address,
      error: errorMessage,
    });
    res.status(502).json({ error: `Gagal refresh whale wallet dari Polymarket: ${errorMessage}` });
  }
}
