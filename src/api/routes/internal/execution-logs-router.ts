import { Router } from 'express';
import { getExecutionLogById, getExecutionLogs } from './execution-logs.js';

export const executionLogsRouter = Router();
executionLogsRouter.get('/', getExecutionLogs);
executionLogsRouter.get('/:id', getExecutionLogById);
