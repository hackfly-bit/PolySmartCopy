import { randomUUID } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { logger } from '../../infrastructure/logging/index.js';
import { metricsCollector } from '../../infrastructure/observability/metrics.js';

export function requestContextMiddleware(req: Request, res: Response, next: NextFunction): void {
  const startedAt = Date.now();
  const correlationId = req.header('x-correlation-id') || randomUUID();
  req.correlationId = correlationId;
  res.setHeader('x-correlation-id', correlationId);

  metricsCollector.requestStarted(req.method);

  res.on('finish', () => {
    const durationMs = Date.now() - startedAt;
    const routePath = req.route?.path ? String(req.route.path) : req.path;
    const routeKey = `${req.method.toUpperCase()} ${routePath}`;
    metricsCollector.requestFinished(routeKey, durationMs, res.statusCode);

    logger.info('Request completed', {
      correlationId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs,
      ip: req.ip,
    });
  });

  next();
}
