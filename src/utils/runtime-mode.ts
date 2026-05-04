import { config } from '../config/index.js';

export function isMainEntrypoint(metaPath?: string, options?: { allowInTest?: boolean }): boolean {
  if (!metaPath) {
    return false;
  }

  const normalized = metaPath.replace(/\\/g, '/').toLowerCase();
  const workerEntry = '/src/worker/index.';
  const apiEntry = '/src/index.';
  const isWorker = normalized.includes(workerEntry);
  const isApi = normalized.includes(apiEntry);

  if (config.NODE_ENV === 'test' && !options?.allowInTest) {
    return false;
  }

  return isWorker || isApi;
}
