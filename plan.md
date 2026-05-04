# Polymarket Execution Guard Layer

This plan outlines the design and implementation of an Execution Guard Layer to intercept and validate orders before they are submitted to the Polymarket CLOB. This will drastically reduce unnecessary error spam and prevent DLQ pollution.

## Proposed Changes

### 1. Error Classification System

#### [NEW] `src/utils/errorClassifier.ts`

- Implement a robust error classification function: `classifyError(errorMsg: string)`.
- **Non-retryable** errors (mapped to immediately move to DLQ):
  - "orderbook does not exist"
  - "market closed"
  - "invalid amount"
  - "min size"
- **Retryable** errors (mapped to requeue):
  - "timeout"
  - "network error"
  - HTTP 5xx errors

### 2. Execution Guard Service

#### [NEW] `src/services/executionGuard.ts`

- Implement `validateExecution(input)` function returning `{ isValid, reason, retryable }`.
- **Market Validation:**
  - Check the database (via `db.getMarketByConditionId`) to ensure the market is active, not closed, and not resolved.
- **Orderbook Validation:**
  - Call `polymarketAdapter.getOrderBook(tokenId)`.
  - Handle `404` errors specifically, returning `{ isValid: false, retryable: false, reason: "Orderbook not found" }`.
  - Cache valid token IDs in memory for 30 seconds to avoid spamming the orderbook API on bursts of signals for the same token.
- **Size Validation:**
  - Compute `notional = price * size`.
  - Enforce a minimum notional size of $1.00 (or market specific if available).

### 3. Worker Integration

#### [MODIFY] `src/worker/index.ts`

- Integrate `validateExecution` inside the `processExecuteJobs` method before submitting the order.
- If the guard rejects the execution:
  - Log structurally: `{ event: "EXECUTION_BLOCKED", reason, marketId, tokenId }`.
  - Route to the correct queue:
    - If `retryable`, increment attempts and requeue (`queue:execute`).
    - If `!retryable`, bypass retry logic and push directly to `queue:execute:dlq`.
- Modify `handleExecuteFailure` to also use `classifyError` for actual execution failures.

## Bonus Improvements Suggested

### Avoiding Signal Overflow (Clipping)

Currently, signal strength is normalized and clipped (e.g., `9.9999`).

- **Improvement:** Apply a Sigmoid or Logarithmic scaling function to raw signal strength instead of hard-clipping. This preserves relative magnitude differences between very strong signals without blowing out the DB constraints.

### Avoiding Invalid Trade Sizing

- **Improvement:** Implement an inventory/position aware sizing model (e.g., fractional Kelly criterion) that inherently caps the max size based on wallet balance and current positions, preventing orders that exceed available funds or risk limits. Also, snap sizes to the market's `minimumTickSize`.

## User Review Required

> [!IMPORTANT]
>
> 1. Do we want to fetch the market status from the local database (via `db.getMarketByConditionId`) or do you prefer a live API check for the market status inside the guard layer? Local DB is faster but relies on the market catalog sync being up to date.
> 2. Should we implement a strict Circuit Breaker (e.g. stop trying entirely if a market fails 5 times in a minute), or is the in-memory TokenID cache + DLQ routing sufficient for now?

Please approve this plan or provide feedback on the open questions!
