import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import 'express-async-errors';
import { config } from '../config/index.js';
import { logger } from '../infrastructure/logging/index.js';
import { webhooksRouter } from './routes/webhooks-router.js';
import { healthRouter } from './routes/health-router.js';
import { cutoverSummaryRouter } from './routes/internal/cutover-summary-router.js';
import { executionLogsRouter } from './routes/internal/execution-logs-router.js';
import { marketsRouter } from './routes/internal/markets-router.js';
import { metricsRouter } from './routes/internal/metrics-router.js';
import { positionsRouter } from './routes/internal/positions-router.js';
import { shadowAuditRouter } from './routes/internal/shadow-audit-router.js';
import { statusRouter } from './routes/internal/status-router.js';
import { queuesRouter } from './routes/internal/queues-router.js';
import { requestContextMiddleware } from './middleware/request-context.js';
import { polymarketAccountsRouter } from './routes/polymarket-accounts-router.js';
import { whaleWalletsRouter } from './routes/whale-wallets-router.js';

export const app = express();

app.use(helmet());
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(requestContextMiddleware);

app.use('/api/webhooks', webhooksRouter);
app.use('/health', healthRouter);
app.use('/internal/cutover-summary', cutoverSummaryRouter);
app.use('/internal/execution-logs', executionLogsRouter);
app.use('/internal/markets', marketsRouter);
app.use('/internal/metrics', metricsRouter);
app.use('/internal/positions', positionsRouter);
app.use('/internal/shadow-audit', shadowAuditRouter);
app.use('/internal/status', statusRouter);
app.use('/internal/queues', queuesRouter);
app.use('/settings/polymarket', polymarketAccountsRouter);
app.use('/settings/whale', whaleWalletsRouter);

app.use((err: Error, req: express.Request, res: express.Response, next: express.NextFunction) => {
  logger.error('Unhandled error', { error: err.message, stack: err.stack });
  res.status(500).json({ error: 'Internal server error' });
});

app.use((req, res) => {
  res.status(404).json({ error: 'Not found' });
});

export function startServer(): void {
  const port = parseInt(config.PORT, 10);
  app.listen(port, () => {
    logger.info(`Server running on port ${port}`, { env: config.NODE_ENV });
  });
}
