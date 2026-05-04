import 'dotenv/config';
import { startServer } from './api/server.js';
import { redis } from './infrastructure/redis/index.js';
import { db } from './infrastructure/database/index.js';
import { logger } from './infrastructure/logging/index.js';
import { isMainEntrypoint } from './utils/runtime-mode.js';

async function main() {
  try {
    logger.info('Starting Polymarket Express API...');
    await redis.connect();
    startServer();
  } catch (error) {
    logger.error('Failed to start server', { error });
    process.exit(1);
  }
}

process.on('SIGINT', async () => {
  logger.info('Shutting down...');
  await redis.close();
  await db.close();
  process.exit(0);
});

process.on('SIGTERM', async () => {
  logger.info('Shutting down...');
  await redis.close();
  await db.close();
  process.exit(0);
});

if (isMainEntrypoint(import.meta.path)) {
  main();
}
