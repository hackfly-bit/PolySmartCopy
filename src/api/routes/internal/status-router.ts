import { Router } from 'express';
import { getInternalStatus } from './status.js';

export const statusRouter = Router();
statusRouter.get('/', getInternalStatus);
