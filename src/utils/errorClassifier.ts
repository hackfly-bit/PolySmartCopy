export interface ErrorClassification {
  retryable: boolean;
  reason: string;
}

const NON_RETRYABLE_PATTERNS = [
  /orderbook does not exist/i,
  /market closed/i,
  /invalid amount/i,
  /min size/i,
  /not found/i,
  /insufficient balance/i,
  /insufficient allowance/i,
  /unauthorized/i,
];

const RETRYABLE_PATTERNS = [
  /network error/i,
  /timeout/i,
  /econnreset/i,
  /econnrefused/i,
  /50\d/i, // 500, 502, 503, 504 etc.
  /rate limit/i,
  /429/i,
];

/**
 * Classifies an error message into retryable or non-retryable.
 */
export function classifyError(error: unknown): ErrorClassification {
  const errorMsg = String(error);

  // Check non-retryable first as they are definitive fail states
  for (const pattern of NON_RETRYABLE_PATTERNS) {
    if (pattern.test(errorMsg)) {
      return {
        retryable: false,
        reason: `Non-retryable error detected: matched '${pattern.source}'`,
      };
    }
  }

  // Check retryable patterns
  for (const pattern of RETRYABLE_PATTERNS) {
    if (pattern.test(errorMsg)) {
      return {
        retryable: true,
        reason: `Retryable error detected: matched '${pattern.source}'`,
      };
    }
  }

  // Default fallback: if it doesn't match known non-retryable, we assume it might be a temporary hiccup
  // but let's be conservative. If it's a completely unknown error, retryable: true is usually safer
  // up to a max retry limit.
  return {
    retryable: true,
    reason: 'Unclassified error, defaulting to retryable',
  };
}
