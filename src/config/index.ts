import dotenv from 'dotenv';
import { z } from 'zod';

dotenv.config();

const booleanFromString = (defaultValue: 'true' | 'false') =>
  z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((value) => value === 'true');

const envSchema = z.object({
  DATABASE_URL: z.string().default('postgresql://user:password@localhost:5432/polymarket'),
  REDIS_URL: z.string().default('redis://localhost:6379'),
  PORT: z.string().default('3000'),
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  POLYMARKET_HOST: z.string().default('https://clob.polymarket.com'),
  POLYMARKET_CHAIN_ID: z.string().default('137'),
  POLYMARKET_API_KEY: z.string().optional(),
  POLYMARKET_API_SECRET: z.string().optional(),
  WALLET_PRIVATE_KEY: z.string().optional(),
  DRY_RUN: booleanFromString('false'),
  EXECUTION_MODE: z.enum(['read-only', 'dry-run', 'live']).optional(),
  DECISION_MODE: z.enum(['manual', 'llm', 'hybrid']).optional(),
  ENABLE_TRADE_PROCESSING: booleanFromString('true'),
  ENABLE_FUSION_PROCESSING: booleanFromString('true'),
  ENABLE_EXECUTION_PROCESSING: booleanFromString('true'),
  ENABLE_ORDER_SYNC: booleanFromString('true'),
  LOG_LEVEL: z.enum(['error', 'warn', 'info', 'debug']).default('info'),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error('Invalid environment variables:', parsed.error.flatten().fieldErrors);
  process.exit(1);
}

const executionMode = parsed.data.EXECUTION_MODE ?? (parsed.data.DRY_RUN ? 'dry-run' : 'live');
const decisionMode = parsed.data.DECISION_MODE ?? 'manual';

export const config = {
  ...parsed.data,
  EXECUTION_MODE: executionMode,
  DECISION_MODE: decisionMode,
  DRY_RUN: executionMode === 'dry-run',
  IS_READ_ONLY: executionMode === 'read-only',
};
