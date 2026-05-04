import { ClobClient, Side, AssetType, OrderType } from '@polymarket/clob-client-v2';
import { Wallet } from 'ethers';
import { db } from '../src/infrastructure/database/index.js';
import { config } from '../src/config/index.js';

const MAX_USD_SPEND = 2.0;

// ─── Helpers ──────────────────────────────────────────────────────────────────

function isValidTokenId(val: any): boolean {
  return typeof val === 'string' && /^\d{10,}$/.test(val.trim());
}

/**
 * Parse clobTokenIds dari gamma-api.
 * Format AKTUAL (konfirmasi dari debug-slug):
 *   string JSON → "[\"96351...\", \"35215...\"]"
 */
function parseClobTokenIds(raw: any): string[] {
  if (!raw) return [];

  // Sudah array JS
  if (Array.isArray(raw)) {
    return raw.map(String).map(s => s.trim()).filter(isValidTokenId);
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();

    // String JSON array → JSON.parse dulu
    if (trimmed.startsWith('[')) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) {
          const result = parsed.map(String).map(s => s.trim()).filter(isValidTokenId);
          if (result.length > 0) return result;
        }
      } catch {
        // Fallback: strip bracket, split koma, strip quotes
      }
      const inner = trimmed.slice(1, -1);
      const parts = inner
        .split(',')
        .map(s => s.trim().replace(/^["'\\]+|["'\\]+$/g, ''))
        .filter(isValidTokenId);
      if (parts.length > 0) return parts;
    }

    // Single token
    if (isValidTokenId(trimmed)) return [trimmed];

    // Koma-separated tanpa bracket
    const parts = trimmed
      .split(',')
      .map(s => s.trim().replace(/^["'\\]+|["'\\]+$/g, ''))
      .filter(isValidTokenId);
    if (parts.length > 0) return parts;
  }

  return [];
}

function parseOutcomePrices(raw: any): number[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw.map(Number).filter(n => !isNaN(n));
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.map(Number).filter(n => !isNaN(n));
    } catch { }
    return raw.split(',').map(s => parseFloat(s.trim())).filter(n => !isNaN(n));
  }
  return [];
}

function extractMarketInfo(marketData: any) {
  const event = Array.isArray(marketData) ? marketData[0] : marketData;
  if (!event) throw new Error("Data market kosong / tidak ditemukan.");

  const markets = event.markets || [];
  if (markets.length === 0) throw new Error("Tidak ada market di event ini.");

  const m = markets[0];
  const question = m.question || event.title || '(unknown)';
  const endDate = m.endDate || event.endDate || '(unknown)';

  const tokens = parseClobTokenIds(m.clobTokenIds);
  if (tokens.length === 0) {
    throw new Error(
      'Tidak bisa parse token ID dari market.\n' +
      '  clobTokenIds type : ' + typeof m.clobTokenIds + '\n' +
      '  clobTokenIds value: ' + JSON.stringify(m.clobTokenIds)
    );
  }

  const tokenId = tokens[0]; // YES
  const noTokenId = tokens[1] || '';

  const outcomePrices = parseOutcomePrices(m.outcomePrices);
  const outcomePriceYes = outcomePrices[0] ?? 0;

  const toNum = (v: any) => (typeof v === 'number' ? v : parseFloat(String(v || '0')));
  const bestAsk = toNum(m.bestAsk);
  const bestBid = toNum(m.bestBid);
  const lastTradePrice = toNum(m.lastTradePrice);

  return { tokenId, noTokenId, question, endDate, bestAsk, bestBid, lastTradePrice, outcomePriceYes };
}

function calcSafeSize(price: number, maxUsd: number): number {
  return Math.floor((maxUsd / price) * 100) / 100;
}

const SEP = '-'.repeat(56);

// ─── Main ─────────────────────────────────────────────────────────────────────

async function main() {
  console.log('=== POLYMARKET SLUG-BASED ORDER EXECUTOR ===\n');

  const args = process.argv.slice(2);
  const slug = args[0];
  if (!slug) {
    console.error('Usage: bun run scripts/debug-order.ts <market-slug> [BUY|SELL] [price] [sigType]');
    console.error('Contoh: bun run scripts/debug-order.ts qatarenergy-announcesresumes-lng-production-in-qatar-by-april-30 BUY 0.998');
    process.exit(1);
  }

  const sideStr = (args[1] || 'BUY').toUpperCase();
  const side = sideStr === 'SELL' ? Side.SELL : Side.BUY;
  const priceArg = args[2] ? parseFloat(args[2]) : null;
  const forcedSigType = args[3] ? parseInt(args[3], 10) : undefined;

  try {
    // ── STEP 1: Fetch & Parse Market ─────────────────────────────────────────
    console.log('STEP 1: Fetch Data Market');
    console.log(SEP);

    const apiUrl = 'https://gamma-api.polymarket.com/events/slug/' + slug;
    console.log('  URL: ' + apiUrl);

    const marketData = await fetch(apiUrl).then(r => {
      if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + r.statusText);
      return r.json();
    });

    const {
      tokenId, noTokenId, question, endDate,
      bestAsk, bestBid, lastTradePrice, outcomePriceYes,
    } = extractMarketInfo(marketData);

    // Tentukan harga final
    let finalPrice = priceArg;
    if (finalPrice === null) {
      const candidates = [bestAsk, lastTradePrice, outcomePriceYes].filter(p => p > 0 && p < 1);
      if (candidates.length === 0) {
        throw new Error(
          'Harga tidak bisa ditentukan otomatis. Berikan harga sebagai argumen ke-3.\n' +
          '  bestAsk=' + bestAsk + ', lastTradePrice=' + lastTradePrice + ', outcomePriceYes=' + outcomePriceYes
        );
      }
      finalPrice = candidates[0];
      console.log('  [AUTO] Harga otomatis: $' + finalPrice);
    }

    const safeSize = calcSafeSize(finalPrice, MAX_USD_SPEND);
    const estimatedCost = +(safeSize * finalPrice).toFixed(4);

    console.log('\n  [OK] Market ditemukan!');
    console.log('  Pertanyaan   : ' + question);
    console.log('  End Date     : ' + endDate);
    console.log('  Token YES    : ' + tokenId.slice(0, 16) + '...' + tokenId.slice(-8));
    console.log('  Token NO     : ' + (noTokenId ? noTokenId.slice(0, 16) + '...' + noTokenId.slice(-8) : '(tidak ada)'));
    console.log('  Best Ask     : $' + bestAsk + '  |  Best Bid: $' + bestBid + '  |  Last Trade: $' + lastTradePrice);
    console.log(SEP + '\n');

    // ── STEP 2: Kredensial ───────────────────────────────────────────────────
    console.log('STEP 2: Inisialisasi Kredensial');
    console.log(SEP);

    if (!config.WALLET_PRIVATE_KEY) throw new Error('WALLET_PRIVATE_KEY tidak tersedia!');
    const wallet = new Wallet(config.WALLET_PRIVATE_KEY);

    const accounts = await db.getActivePolymarketAccounts();
    const account = accounts[0];
    if (!account) throw new Error('Tidak ada account Polymarket aktif di database.');
    if (!account.api_key || !account.api_secret) throw new Error('Akun tidak memiliki API KEY atau SECRET.');

    const chainId = parseInt(config.POLYMARKET_CHAIN_ID || '137', 10);
    const sigType = forcedSigType ?? (account.signature_type ?? 1);

    const clientOptions: any = {
      host: config.POLYMARKET_HOST || 'https://clob.polymarket.com',
      chain: chainId,
      signatureType: sigType,
      signer: wallet,
      creds: {
        key: account.api_key,
        secret: account.api_secret,
        passphrase: account.api_passphrase || '',
      },
    };
    if (account.funder_address) clientOptions.funderAddress = account.funder_address;

    console.log('  Host           : ' + clientOptions.host);
    console.log('  Chain ID       : ' + clientOptions.chain);
    console.log('  Signature Type : ' + clientOptions.signatureType);
    console.log('  Wallet Address : ' + wallet.address);
    console.log('  Funder Address : ' + (clientOptions.funderAddress || '(none)'));
    console.log('  API Key        : ' + clientOptions.creds.key.slice(0, 8) + '***');
    console.log('  Passphrase     : ' + (clientOptions.creds.passphrase ? '*** (diset)' : '(kosong)'));
    console.log(SEP + '\n');

    // ── STEP 3: Ringkasan Order ──────────────────────────────────────────────
    console.log('STEP 3: Parameter Order');
    console.log(SEP);
    console.log('  Slug           : ' + slug);
    console.log('  Side           : ' + sideStr + ' YES');
    console.log('  Token YES ID   : ' + tokenId.slice(0, 20) + '...' + tokenId.slice(-8));
    console.log('  Harga / Share  : $' + finalPrice);
    console.log('  Size (Shares)  : ' + safeSize);
    console.log('  Estimasi Biaya : $' + estimatedCost + '  (limit: $' + MAX_USD_SPEND + ')');

    if (estimatedCost > MAX_USD_SPEND) {
      throw new Error('Estimasi biaya $' + estimatedCost + ' melebihi limit $' + MAX_USD_SPEND + '!');
    }
    console.log(SEP + '\n');

    const client = new ClobClient(clientOptions);

    // ── STEP 4: Koneksi & Saldo ──────────────────────────────────────────────
    console.log('STEP 4: Koneksi & Saldo');
    console.log(SEP);

    try {
      const serverTime = await client.getServerTime();
      console.log('  [OK] Server Time : ' + serverTime);
    } catch (e: any) {
      console.log('  [FAIL] Heartbeat : ' + (e.message || String(e)));
    }

    try {
      const [balUsdc, balToken] = await Promise.all([
        client.getBalanceAllowance({ asset_type: AssetType.COLLATERAL }),
        client.getBalanceAllowance({ asset_type: AssetType.CONDITIONAL, token_id: tokenId }),
      ]);
      const usdcRaw = Number(balUsdc.balance ?? 0);
      const usdcHuman = (usdcRaw / 1_000_000).toFixed(2);
      console.log('  [OK] Saldo USDC  : $' + usdcHuman + '  (raw: ' + usdcRaw + ')');
      console.log('  [OK] Saldo Token : ' + (balToken.balance ?? 'N/A') + ' shares');
    } catch (e: any) {
      console.log('  [FAIL] Cek saldo : ' + (e.message || String(e)));
      const errData = (e as any)?.response?.data;
      if (errData) console.log('         Server   : ' + JSON.stringify(errData));
    }

    console.log(SEP + '\n');

    // ── STEP 5: Konfirmasi & Eksekusi ────────────────────────────────────────
    const confirm = prompt(
      'Konfirmasi: ' + sideStr + ' YES  ' + safeSize + ' shares @ $' + finalPrice +
      '  (est. $' + estimatedCost + ')\nMarket: "' + question + '"\nLanjutkan? (y/N): '
    );

    if (confirm?.toLowerCase() !== 'y') {
      console.log('\nDibatalkan.');
      process.exit(0);
    }

    console.log('\nSTEP 5: Mengirim Order...');
    console.log(SEP);

    // ── 5a: Fetch tickSize & negRisk (WAJIB untuk signing yang benar) ────────
    console.log('  [1/3] Mengambil tickSize & negRisk dari CLOB...');
    let tickSize: string;
    let negRisk: boolean;
    try {
      const [ts, nr] = await Promise.all([
        client.getTickSize(tokenId),
        client.getNegRisk(tokenId),
      ]);
      tickSize = ts.minimum_tick_size ?? ts ?? '0.01';
      negRisk = nr ?? false;
      console.log('  [OK] tickSize : ' + tickSize);
      console.log('  [OK] negRisk  : ' + negRisk);
    } catch (e: any) {
      console.log('  [WARN] Gagal fetch tickSize/negRisk, pakai default 0.01/false');
      console.log('         Error: ' + (e?.message || String(e)));
      tickSize = '0.01';
      negRisk = false;
    }

    const orderOptions = { tickSize, negRisk };

    // Validasi harga sesuai tickSize
    const tickDecimals = tickSize.includes('.') ? tickSize.split('.')[1].length : 0;
    const priceRounded = parseFloat(finalPrice!.toFixed(tickDecimals));
    if (priceRounded !== finalPrice) {
      console.log('  [WARN] Harga $' + finalPrice + ' dibulatkan ke tick → $' + priceRounded);
      finalPrice = priceRounded;
    }

    // ── 5b: Sign order lokal ─────────────────────────────────────────────────
    console.log('\n  [2/3] Membuat & menandatangani order...');
    const signedOrder = await client.createOrder(
      {
        tokenID: tokenId,
        side,
        size: safeSize,
        price: finalPrice!,
        expiration: 0,
      },
      orderOptions,
    );
    console.log('  [OK] Order ditandatangani:');
    console.log('       tokenId     : ' + signedOrder.tokenId);
    console.log('       makerAmount : ' + signedOrder.makerAmount + '  → $' + (Number(signedOrder.makerAmount) / 1_000_000).toFixed(4));
    console.log('       takerAmount : ' + signedOrder.takerAmount);
    console.log('       side        : ' + signedOrder.side);
    console.log('       signatureType: ' + signedOrder.signatureType);

    // ── 5c: POST ke server CLOB ──────────────────────────────────────────────
    console.log('\n  [3/3] Posting order ke server Polymarket (GTC)...');
    const postResult = await client.postOrder(signedOrder, OrderType.GTC);

    console.log('\n=== SERVER RESPONSE (RAW) ===');
    console.log(SEP);
    console.log(JSON.stringify(postResult, null, 2));

    console.log('\n=== STATUS ===');
    console.log(SEP);
    const orderId = postResult?.orderID ?? postResult?.order_id ?? postResult?.id;
    const status = postResult?.status;
    const errorMsg = postResult?.error ?? postResult?.errorMsg ?? postResult?.errorMessage;
    const success = postResult?.success;

    if (success === true || orderId) {
      console.log('  [OK] Order berhasil masuk ke order book!');
      console.log('  Order ID : ' + (orderId || '(lihat raw response)'));
      console.log('  Status   : ' + (status || 'live'));
      console.log('  Cek di   : https://polymarket.com/profile/' + wallet.address);
    } else {
      console.log('  [FAIL] Server menolak order.');
      console.log('  Error : ' + (errorMsg || JSON.stringify(postResult)));
    }

  } catch (error: any) {
    console.error('\n=== ERROR ===');
    console.error(SEP);
    if (error?.response) {
      console.error('[HTTP ' + error.response.status + '] ' + error.response.statusText);
      console.error(JSON.stringify(error.response.data, null, 2));
    } else {
      console.error(error?.message ?? String(error));
    }
  } finally {
    await db.close();
    process.exit(0);
  }
}

main().catch(console.error);