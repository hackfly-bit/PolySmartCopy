import { Router } from 'express';
import { createShadowAuditSnapshot, getShadowAudit, listShadowAuditSnapshots } from './shadow-audit.js';

export const shadowAuditRouter = Router();
shadowAuditRouter.get('/', getShadowAudit);
shadowAuditRouter.get('/snapshots', listShadowAuditSnapshots);
shadowAuditRouter.post('/snapshot', createShadowAuditSnapshot);
