# AGENTS.md - Polymarket JS Express Migration

## Project Overview

Express.js migration dari Laravel backend untuk integrasi Polymarket CLOB API. Project ini menggunakan Bun runtime, TypeScript, dan arsitektur 3 lapis.

**Referensi Utama:**
- Dokumen Migrasi: `laravel-to-express-migration.md`
- API Documentation: https://docs.polymarket.com/

## Tech Stack

- **Runtime**: Bun
- **Language**: TypeScript
- **API Framework**: Express.js
- **Database**: PostgreSQL (via `pg`)
- **Cache/Queue**: Redis (via `ioredis`)
- **Polymarket SDK**: `@polymarket/clob-client-v2`
- **Wallet Signing**: `ethers@5`
- **Validation**: `zod`
- **Logging**: `winston`

## Reference Documents

### 1. Migration Document (`laravel-to-express-migration.md`)

Dokumen ini berisi:
- **Prinsip Migrasi**: Database-first, schema tidak berubah
- **3-Layer Architecture**: API Layer, Worker Layer, Infrastructure Layer
- **Flow Inti**: Webhook → Dedupe → ProcessWalletTrade → AggregateSignal → FusionDecision → ExecuteTrade → ExecutionLog
- **Masalah Kunci**: Auth L1/L2, EIP-712 signing, balance validation, idempotency, order sync

### 2. Polymarket Documentation (docs.polymarket.com)

**API Methods:**
- **L1 Methods** (wallet signer, no API credentials): untuk setup awal
- **L2 Methods** (API credentials): untuk trading dan position management
- **Public Methods**: market data, orderbook, prices (no auth)
- **Builder Methods**: order attribution, volume tracking

**Key Concepts:**
- Order Lifecycle: creation → settlement
- Markets & Events: condition_id sebagai kunci domain
- Positions & Tokens: outcome tokens
- Fees: trading fees structure
- Gasless Transactions: proxy wallet transactions

**SDK & Clients:**
- TypeScript: `@polymarket/clob-client-v2`
- Python: `py-clob-client-v2`
- Rust: `polymarket-client-sdk`
- Relayer SDK: `@polymarket/builder-relayer-client`

## Architecture

```
src/
├── api/                      # API Layer
│   ├── routes/
│   │   ├── webhooks.ts      # Polymarket webhook handler
│   │   ├── health.ts        # Health check
│   │   └── *_router.ts      # Express routers
│   └── server.ts             # Express app setup
├── config/
│   └── index.ts              # Zod environment validation
├── infrastructure/           # Infrastructure Layer
│   ├── database/             # PostgreSQL connection + typed queries
│   ├── redis/                # Redis connection + helpers
│   ├── logging/              # Winston logger
│   ├── polymarket/           # Polymarket SDK wrapper
│   │   ├── client.ts         # ClobClient singleton
│   │   ├── auth.ts           # L1/L2 auth + EIP-712 signing
│   │   └── order-execution.ts # Order execution service
│   └── fusion/
│       └── engine.ts         # Signal aggregation + fusion decision
├── worker/
│   └── index.ts              # Trade processing worker
├── types/
│   └── database.ts            # TypeScript interfaces matching DB schema
└── index.ts                  # Entry point
```

## Database Schema (PostgreSQL)

### Key Tables
- `execution_logs` - Audit trail untuk semua operasi
- `wallet_trades` - Trade yang dieksekusi
- `orders` - Order tracking dengan idempotency
- `signals` - Signal aggregation
- `wallets` - Wallet management
- `markets` - Market data
- `polymarket_accounts` - Account dengan priority + risk limits

### Important Columns
- `orders.idempotency_key` - Unik per order, prevent duplicate
- `orders.status` - pending, filled, cancelled, expired
- `polymarket_accounts.priority` - Account priority untuk routing
- `polymarket_accounts.last_balance_usd` - Balance untuk preflight check
- `markets.condition_id` - Kunci domain unique per market
- `wallets.address` - Unique wallet address

## Code Conventions

### TypeScript
- Always use explicit types, no `any` unless necessary
- Use `import type` for type-only imports
- All interfaces match PostgreSQL schema exactly
- Use Zod for runtime validation (env, webhooks)

### File Naming
- Use kebab-case: `order-execution.ts`, `webhooks-router.ts`
- Index files for barrel exports
- Separate router files: `*_router.ts`

### Error Handling
- Always log errors with context
- Use `execution_logs` table for audit trail
- Return typed results: `{ success: boolean, error?: string }`

### Async/Await
- Always use `Promise<T>` return types on async methods
- Wrap operations in try/catch with logging
- Use `execution_logs` to track operation status

## Environment Variables

| Variable | Required | Description |
|----------|----------|-------------|
| `DATABASE_URL` | Yes | PostgreSQL connection string |
| `REDIS_URL` | Yes | Redis connection string |
| `POLYMARKET_HOST` | Yes | CLOB API host (https://clob.polymarket.com) |
| `POLYMARKET_CHAIN_ID` | Yes | Chain ID (137 = Polygon) |
| `POLYMARKET_API_KEY` | For L2 | API key for authenticated requests |
| `POLYMARKET_API_SECRET` | For L2 | API secret |
| `WALLET_PRIVATE_KEY` | For L1 | Wallet for signing (tanpa prefix 0x) |
| `LOG_LEVEL` | No | Logging level |

## API Endpoints

### Webhooks
```
POST /api/webhooks/polymarket
```
Body:
```json
{
  "txHash": "0x...",
  "logIndex": "0",
  "market": "condition_id",
  "side": "BUY|SELL",
  "size": "100",
  "price": "0.55",
  "timestamp": 1234567890
}
```

### Health
```
GET /health
```

## Worker Queues

| Queue | Purpose |
|-------|---------|
| `queue:trades` | Incoming webhook jobs |
| `queue:fusion` | Debounced fusion decisions |
| `queue:execute` | Execute trade jobs |

## Key Services

### `polymarketAuthService`
- `buildL1Headers()` - Signature-based auth (wallet signMessage)
- `buildL2Headers()` - API key auth (HMAC-SHA256)
- `signOrder()` - EIP-712 order signing
- `isConfigured()` - Check if ready

### `orderExecutionService`
- `executeOrder()` - Execute dengan balance check + idempotency
- `checkBalance()` - Preflight balance validation
- `cancelOrder()` - Cancel via SDK
- `syncOrderStatus()` - Sync dari Polymarket

### `fusionEngineService`
- `makeDecision()` - Fusion decision dengan risk check
- Aggregate signals + sigmoid normalization
- Risk limits dari `polymarket_accounts`

## Development Commands

```bash
bun run dev        # Start dengan hot reload
bun run build      # Build production
bun run start      # Start production
bun run worker     # Start worker process
bun run typecheck  # TypeScript validation
```

## Adding New Features

1. **New database query** → Add method to `src/infrastructure/database/index.ts`
2. **New webhook handler** → Add route to `src/api/routes/`
3. **New worker queue** → Add consumer in `src/worker/index.ts`
4. **New Polymarket API call** → Add to `src/infrastructure/polymarket/client.ts`

## Important Notes

- **Deduplication**: Webhook menggunakan `dedupe:{txHash}:{logIndex}` di Redis
- **Idempotency**: Orders gunakan `idempotency_key` di database
- **Debouncing**: Fusion decision di-debounce 60 detik per market
- **Balance Check**: Selalu check `last_balance_usd` sebelum eksekusi
- **Execution Logs**: Semua operasi di-log ke `execution_logs` table

## Security

- Never log sensitive data (private keys, API secrets)
- Always validate webhook payloads with Zod
- Use idempotency keys for order operations
- Check balance before executing trades

## graphify

This project has a graphify knowledge graph at graphify-out/.

Rules:
- Before answering architecture or codebase questions, read graphify-out/GRAPH_REPORT.md for god nodes and community structure
- If graphify-out/wiki/index.md exists, navigate it instead of reading raw files
- For cross-module "how does X relate to Y" questions, prefer `graphify query "<question>"`, `graphify path "<A>" "<B>"`, or `graphify explain "<concept>"` over grep — these traverse the graph's EXTRACTED + INFERRED edges instead of scanning files
- After modifying code files in this session, run `graphify update .` to keep the graph current (AST-only, no API cost)