import { Router } from 'express';
import { getPositions } from './positions.js';

export const positionsRouter = Router();
positionsRouter.get('/', getPositions);
