import { ClobClient, OrderType, Side } from "@polymarket/clob-client-v2";
import { config } from "../../config/index.js";
import { logger } from "../logging/index.js";
import { getClobClient, resetClobClient } from "./client.js";
import { db } from "../database/index.js";
import { metricsCollector } from "../observability/metrics.js";
import { runtimeRolloutService } from "../runtime/rollout-settings.js";
import type { Order, PolymarketAccount } from "../../types/database.js";
import { Wallet } from "ethers";

export interface OrderRequest {
  marketId: string;
  conditionId: string;
  tokenId: string;
  side: "BUY" | "SELL";
  size: number;
  price: number;
  accountId?: number;
}

export interface OrderResult {
  success: boolean;
  orderId?: string;
  error?: string;
  rawResponse?: any;
}

export interface BalanceCheck {
  hasBalance: boolean;
  currentBalance: number;
  requiredBalance: number;
  shortfall: number;
}

export class OrderExecutionService {
  constructor() { }

  async executeOrder(request: OrderRequest): Promise<OrderResult> {
    const startTime = Date.now();
    const rollout = await runtimeRolloutService.getSettings();

    await db.createExecutionLog("ORDER_SUBMIT", request.marketId, null, "create", "pending", null, { request }, null);

    try {
      const balanceCheck = await this.checkBalance(request);
      if (!balanceCheck.hasBalance) {
        const error = `Insufficient balance. Required: ${balanceCheck.requiredBalance}, Available: ${balanceCheck.currentBalance}`;
        logger.warn("Order rejected - insufficient balance", { error });

        await db.createExecutionLog("ORDER_REJECTED", request.marketId, null, "balance_check", "error", error, { balanceCheck }, false);

        return { success: false, error };
      }

      const idempotencyKey = `${request.conditionId}-${request.tokenId}-${Date.now()}`;

      const existingOrder = await db.query<{ id: number }>("SELECT id FROM orders WHERE idempotency_key = $1", [idempotencyKey]);
      if (existingOrder.rows.length > 0) {
        return {
          success: false,
          error: "Duplicate order (idempotency key exists)",
        };
      }

      const account = request.accountId
        ? await db.query<PolymarketAccount>("SELECT * FROM polymarket_accounts WHERE id = $1 LIMIT 1", [request.accountId])
        : await db.query<PolymarketAccount>(
          `SELECT *
             FROM polymarket_accounts
             WHERE is_active = true
               AND api_key IS NOT NULL
               AND api_secret IS NOT NULL
             ORDER BY (CASE WHEN credential_status = 'valid' THEN 0 ELSE 1 END) ASC, priority ASC, id ASC
             LIMIT 1`,
        );
      const selectedAccount = account.rows[0] || null;
      if (!selectedAccount) {
        return {
          success: false,
          error: "No active Polymarket account available",
        };
      }

      const guardResult = await this.validateAccountGuards(request, selectedAccount);
      if (!guardResult.passed) {
        const reason = guardResult.reason || "Order blocked by account risk guard";
        await db.createExecutionLog(
          "ORDER_REJECTED",
          request.marketId,
          null,
          "risk_guard",
          "error",
          reason,
          { request, accountId: selectedAccount.id, guard: guardResult },
          false,
        );
        logger.warn("Order rejected by account guard", {
          accountId: selectedAccount.id,
          accountSlug: selectedAccount.account_slug,
          reason,
          details: guardResult.details,
        });
        return { success: false, error: reason };
      }

      const market = await db.getMarketByConditionId(request.conditionId);

      const sideEnum = request.side === "BUY" ? Side.BUY : Side.SELL;

      const orderPayload = {
        tokenID: request.tokenId,
        side: sideEnum,
        size: request.size,
        price: request.price,
        expiration: 0,
        salt: Math.floor(Math.random() * 1000000),
      };

      const orderRecord = await db.createOrder(
        market?.id || null,
        request.conditionId,
        request.tokenId,
        request.side,
        "MARKET",
        request.price,
        request.size,
        0,
        "pending",
        selectedAccount.id || null,
        idempotencyKey,
        orderPayload,
      );

      if (rollout.isReadOnly) {
        const readOnlyResponse = {
          readOnly: true,
          message: "Order skipped because execution mode is read-only",
        };

        await db.updateOrderStatus(orderRecord.id, "cancelled", 0, readOnlyResponse);
        await db.createExecutionLog(
          "ORDER_SKIPPED_READ_ONLY",
          request.marketId,
          null,
          "submit",
          "success",
          "Read-only mode enabled: order not submitted to Polymarket",
          {
            request,
            orderRecordId: orderRecord.id,
            executionMode: rollout.executionMode,
          },
          false,
        );

        logger.info("Order skipped in read-only mode", {
          orderRecordId: orderRecord.id,
          market: request.marketId,
          side: request.side,
          size: request.size,
          price: request.price,
        });

        return {
          success: false,
          error: "Execution mode is read-only: order not submitted",
          rawResponse: readOnlyResponse,
        };
      }

      if (rollout.dryRun) {
        const dryRunOrderId = `dryrun-${orderRecord.id}-${Date.now()}`;
        const dryRunResponse = {
          orderID: dryRunOrderId,
          dryRun: true,
          message: "Order was simulated and not submitted to Polymarket",
        };

        await db.updateOrderStatus(orderRecord.id, "filled", request.size, dryRunResponse);
        await db.upsertPositionFromOrder({
          orderId: orderRecord.id,
          marketId: request.marketId,
          side: request.side,
          entryPrice: request.price,
          size: request.size,
          status: "open",
          marketRefId: market?.id || null,
          conditionId: request.conditionId,
          tokenId: request.tokenId,
        });

        await db.createExecutionLog(
          "ORDER_DRY_RUN",
          request.marketId,
          null,
          "submit",
          "success",
          "Dry-run mode enabled: order not submitted to Polymarket",
          { orderId: dryRunOrderId, request, dryRun: true },
          false,
        );

        logger.info("Order simulated in dry-run mode", {
          orderId: dryRunOrderId,
          market: request.marketId,
          side: request.side,
          size: request.size,
          price: request.price,
        });

        return {
          success: true,
          orderId: dryRunOrderId,
          rawResponse: dryRunResponse,
        };
      }

      const submitStart = Date.now();
      let submitResult: unknown = undefined;
      let recoveredUnauthorized = false;
      let recoveredSignatureContext = false;
      for (let attempt = 0; attempt < 2; attempt += 1) {
        try {
          submitResult = await this.submitLimitOrderOnce(orderPayload);
        } catch (submitError) {
          const submitErrorDetails = this.extractApiErrorDetails(submitError);
          this.capturePolymarketErrorMetric(submitErrorDetails.message);

          if (
            submitErrorDetails.message?.includes("the orderbook") &&
            submitErrorDetails.message?.includes("does not exist")
          ) {
            await db.ensureObservedMarket({
              conditionId: request.conditionId,
              closed: true,
              active: false,
            });
            await db.updateOrderStatus(orderRecord.id, "cancelled", 0, submitErrorDetails);
            logger.warn("Orderbook does not exist. Market closed and order cancelled.", {
              conditionId: request.conditionId,
              tokenId: request.tokenId,
            });
            return {
              success: false,
              error: submitErrorDetails.message,
              rawResponse: submitErrorDetails,
            };
          }

          if (!recoveredUnauthorized && this.isUnauthorizedApiError(submitErrorDetails)) {
            await db.createExecutionLog(
              "ORDER_AUTH_RECOVERY",
              request.marketId,
              null,
              "submit",
              "pending",
              "Unauthorized/Invalid API key detected, attempting credential recovery",
              { request, apiError: submitErrorDetails },
              false,
            );
            await this.recoverCredentialsForAccount(selectedAccount);
            resetClobClient();
            recoveredUnauthorized = true;
            continue;
          }
          throw submitError;
        }

        const responseError = this.extractSubmitError(submitResult);
        if (!responseError) {
          break;
        }

        const responseStatus = this.extractResponseStatus(submitResult);

        if (
          responseError.includes("the orderbook") &&
          responseError.includes("does not exist")
        ) {
          await db.ensureObservedMarket({
            conditionId: request.conditionId,
            closed: true,
            active: false,
          });
          const responseApiError = {
            message: responseError,
            status: responseStatus,
            responseBody: this.scrubApiErrorBody(
              this.toRecord(submitResult) || submitResult,
            ),
          };
          await db.updateOrderStatus(orderRecord.id, "cancelled", 0, responseApiError);
          logger.warn("Orderbook does not exist. Market closed and order cancelled.", {
            conditionId: request.conditionId,
            tokenId: request.tokenId,
          });
          return {
            success: false,
            error: responseError,
            rawResponse: responseApiError,
          };
        }

        const isUnauthorizedResponse = this.isUnauthorizedApiError({
          message: responseError,
          status: responseStatus,
        });
        const isInvalidSignatureResponse = this.isInvalidSignatureError({
          message: responseError,
          status: responseStatus,
        });

        if (!recoveredUnauthorized && isUnauthorizedResponse) {
          await db.createExecutionLog(
            "ORDER_AUTH_RECOVERY",
            request.marketId,
            null,
            "submit",
            "pending",
            "Unauthorized/Invalid API key response detected, attempting credential recovery",
            {
              request,
              apiError: {
                message: responseError,
                status: responseStatus,
                responseBody: this.scrubApiErrorBody(this.toRecord(submitResult) || submitResult),
              },
            },
            false,
          );
          await this.recoverCredentialsForAccount(selectedAccount);
          resetClobClient();
          recoveredUnauthorized = true;
          continue;
        }
        if (!recoveredSignatureContext && isInvalidSignatureResponse) {
          await db.createExecutionLog(
            "ORDER_SIGNATURE_RECOVERY",
            request.marketId,
            null,
            "submit",
            "pending",
            "Invalid signature detected, attempting signature context realignment",
            {
              request,
              accountId: selectedAccount.id,
              apiError: {
                message: responseError,
                status: responseStatus,
                responseBody: this.scrubApiErrorBody(this.toRecord(submitResult) || submitResult),
              },
            },
            false,
          );
          await this.realignSignatureContext(selectedAccount);
          resetClobClient();
          recoveredSignatureContext = true;
          continue;
        }
        break;
      }
      const submitDurationMs = Date.now() - submitStart;

      const responseError = this.extractSubmitError(submitResult);
      if (responseError) {
        const responseStatus = this.extractResponseStatus(submitResult);
        const responseApiError = {
          message: responseError,
          status: responseStatus,
          responseBody: this.scrubApiErrorBody(this.toRecord(submitResult) || submitResult),
        };

        this.capturePolymarketErrorMetric(`${responseStatus || ""} ${responseError}`.trim());
        await db.updateOrderStatus(orderRecord.id, "pending", 0, this.toRecord(submitResult));
        await db.createExecutionLog(
          "ORDER_FAILED",
          request.marketId,
          null,
          "submit",
          "error",
          responseError,
          { request, apiError: responseApiError },
          false,
        );

        logger.error("Order submit rejected by Polymarket API", {
          marketId: request.marketId,
          conditionId: request.conditionId,
          tokenId: request.tokenId,
          apiError: responseApiError,
        });

        return {
          success: false,
          error: responseError,
          rawResponse: responseApiError,
        };
      }

      const executionTime = Date.now() - startTime;
      const submittedOrderId = this.extractOrderId(submitResult);

      if (submittedOrderId) {
        await db.updateOrderStatus(orderRecord.id, "open", 0, this.toRecord(submitResult) || { result: submitResult });
        await db.attachPolymarketOrderId(orderRecord.id, submittedOrderId);

        await db.createExecutionLog(
          "ORDER_SUBMITTED",
          request.marketId,
          null,
          "submit",
          "success",
          null,
          {
            orderId: submittedOrderId,
            executionTimeMs: executionTime,
            submitDurationMs,
          },
          null,
        );

        logger.info("Order executed successfully", {
          orderId: submittedOrderId,
          market: request.marketId,
          side: request.side,
          size: request.size,
          price: request.price,
        });

        return {
          success: true,
          orderId: submittedOrderId,
          rawResponse: submitResult,
        };
      }

      await db.updateOrderStatus(orderRecord.id, "pending", 0, this.toRecord(submitResult));
      const submitError = this.extractSubmitError(submitResult);
      const fallbackError = submitError || "Order submitted but no order ID returned";
      logger.warn("Order submit returned without order ID", {
        marketId: request.marketId,
        conditionId: request.conditionId,
        tokenId: request.tokenId,
        submitResult,
      });
      return {
        success: false,
        error: fallbackError,
        rawResponse: submitResult,
      };
    } catch (error) {
      const errorDetails = this.extractApiErrorDetails(error);
      const errorMessage = errorDetails.message;
      this.capturePolymarketErrorMetric(errorMessage);

      if (
        errorMessage?.includes("the orderbook") &&
        errorMessage?.includes("does not exist")
      ) {
        await db.ensureObservedMarket({
          conditionId: request.conditionId,
          closed: true,
          active: false,
        });
        logger.warn("Orderbook does not exist. Market closed.", {
          conditionId: request.conditionId,
          tokenId: request.tokenId,
        });
      }

      await db.createExecutionLog(
        "ORDER_FAILED",
        request.marketId,
        null,
        "submit",
        "error",
        errorMessage,
        { request, apiError: errorDetails },
        false,
      );

      logger.error("Order execution failed", {
        error: errorMessage,
        request,
        apiError: errorDetails,
      });

      return { success: false, error: errorMessage, rawResponse: errorDetails };
    }
  }

  async checkBalance(request: OrderRequest): Promise<BalanceCheck> {
    try {
      const accounts = await db.getActivePolymarketAccounts();
      if (accounts.length === 0) {
        return {
          hasBalance: false,
          currentBalance: 0,
          requiredBalance: request.size * request.price,
          shortfall: request.size * request.price,
        };
      }

      const account = accounts[0];
      const currentBalance = this.toNumber(account.last_balance_usd);
      const requiredBalance = request.size * request.price;
      const hasBalance = currentBalance >= requiredBalance;

      return {
        hasBalance,
        currentBalance,
        requiredBalance,
        shortfall: hasBalance ? 0 : requiredBalance - currentBalance,
      };
    } catch (error) {
      logger.error("Balance check failed", { error });
      return {
        hasBalance: false,
        currentBalance: 0,
        requiredBalance: request.size * request.price,
        shortfall: request.size * request.price,
      };
    }
  }

  private toNumber(value: unknown): number {
    if (typeof value === "number") return Number.isFinite(value) ? value : 0;
    if (typeof value === "string") {
      const parsed = Number.parseFloat(value);
      return Number.isFinite(parsed) ? parsed : 0;
    }
    return 0;
  }

  private hasLimit(value: unknown): boolean {
    return this.toNumber(value) > 0;
  }

  private async validateAccountGuards(
    request: OrderRequest,
    account: PolymarketAccount,
  ): Promise<{
    passed: boolean;
    reason?: string;
    details?: Record<string, unknown>;
  }> {
    const size = this.toNumber(request.size);
    const price = this.toNumber(request.price);
    const orderNotional = size * price;

    const maxOrderSize = this.toNumber(account.max_order_size);
    if (this.hasLimit(account.max_order_size) && size > maxOrderSize) {
      return {
        passed: false,
        reason: `Order size melebihi max_order_size (${size} > ${maxOrderSize})`,
      };
    }

    const maxOrderSizeUsd = this.toNumber(account.max_order_size_in_usd);
    if (this.hasLimit(account.max_order_size_in_usd) && orderNotional > maxOrderSizeUsd) {
      return {
        passed: false,
        reason: `Notional order melebihi max_order_size_in_usd (${orderNotional} > ${maxOrderSizeUsd})`,
      };
    }

    const cooldownUntil = account.cooldown_until ? new Date(account.cooldown_until) : null;
    if (cooldownUntil && cooldownUntil.getTime() > Date.now()) {
      return {
        passed: false,
        reason: `Account masih cooldown sampai ${cooldownUntil.toISOString()}`,
      };
    }

    const snapshot = await db.getPolymarketAccountRiskSnapshot(account.id, request.conditionId);
    const maxOpenPositions = this.toNumber(account.max_open_positions);
    if (this.hasLimit(account.max_open_positions) && snapshot.open_positions_total >= maxOpenPositions) {
      return {
        passed: false,
        reason: `Max open positions tercapai (${snapshot.open_positions_total}/${maxOpenPositions})`,
        details: { snapshot },
      };
    }

    const maxOpenPerMarket = this.toNumber(account.max_open_positions_per_market);
    if (this.hasLimit(account.max_open_positions_per_market) && snapshot.open_positions_for_market >= maxOpenPerMarket) {
      return {
        passed: false,
        reason: `Max open positions per market tercapai (${snapshot.open_positions_for_market}/${maxOpenPerMarket})`,
        details: { snapshot },
      };
    }

    const maxExposureUsd = this.toNumber(account.max_exposure_usd);
    if (this.hasLimit(account.max_exposure_usd) && snapshot.open_exposure_usd + orderNotional > maxExposureUsd) {
      return {
        passed: false,
        reason: `Exposure USD melebihi max_exposure_usd (${snapshot.open_exposure_usd + orderNotional} > ${maxExposureUsd})`,
        details: { snapshot, orderNotional },
      };
    }

    const maxDailyLoss = this.toNumber(account.max_daily_loss_position);
    if (this.hasLimit(account.max_daily_loss_position) && snapshot.daily_closed_pnl_usd <= -maxDailyLoss) {
      return {
        passed: false,
        reason: `Batas max_daily_loss_position tercapai (${snapshot.daily_closed_pnl_usd} <= -${maxDailyLoss})`,
        details: { snapshot },
      };
    }

    const maxDailyWin = this.toNumber(account.max_daily_win_position);
    if (this.hasLimit(account.max_daily_win_position) && snapshot.daily_closed_pnl_usd >= maxDailyWin) {
      return {
        passed: false,
        reason: `Batas max_daily_win_position tercapai (${snapshot.daily_closed_pnl_usd} >= ${maxDailyWin})`,
        details: { snapshot },
      };
    }

    return {
      passed: true,
      details: {
        snapshot,
        orderNotional,
        dailyLimitMode: account.daily_limit_mode,
      },
    };
  }

  async cancelOrder(orderId: string): Promise<boolean> {
    try {
      await db.createExecutionLog("ORDER_CANCEL", null, null, "cancel", "pending", null, { orderId }, null);

      const client = await getClobClient();
      const result = await client.cancelOrder({ orderID: orderId });

      await db.createExecutionLog(
        "ORDER_CANCEL",
        null,
        null,
        "cancel",
        result.success ? "success" : "error",
        result.success ? null : "Cancel failed",
        { orderId, result },
        result.success,
      );

      return result.success;
    } catch (error) {
      logger.error("Cancel order failed", { orderId, error });
      return false;
    }
  }

  async getOpenOrders(): Promise<Order[]> {
    return db.getOrdersByStatus("pending");
  }

  async syncOrderStatus(orderId: string): Promise<Order | null> {
    try {
      const syncStart = Date.now();
      const client = await getClobClient();
      const order = await client.getOrder(orderId);
      const syncDurationMs = Date.now() - syncStart;

      if (!order) {
        return null;
      }

      let newStatus = "pending";
      if ((order as any).status === "FILLED") newStatus = "filled";
      else if ((order as any).status === "CANCELLED") newStatus = "cancelled";
      else if ((order as any).status === "EXPIRED") newStatus = "expired";

      const internalOrder = await db.query<Order>("SELECT id FROM orders WHERE polymarket_order_id = $1 LIMIT 1", [orderId]);
      if (internalOrder.rows.length === 0) {
        return null;
      }

      const updated = await db.updateOrderStatus(
        internalOrder.rows[0].id,
        newStatus,
        typeof (order as any).filled_size === "number" ? (order as any).filled_size : undefined,
        order,
      );

      if (updated) {
        await this.reconcilePositionForOrder(updated, order as any);
        await db.createExecutionLog(
          "ORDER_SYNCED",
          updated.condition_id,
          null,
          "sync",
          "success",
          null,
          { orderId, syncDurationMs, status: updated.status },
          null,
        );
      }

      return updated;
    } catch (error) {
      logger.error("Sync order status failed", { orderId, error });
      this.capturePolymarketErrorMetric(String(error));
      return null;
    }
  }

  private capturePolymarketErrorMetric(errorMessage: string): void {
    const normalized = errorMessage.toLowerCase();
    if (normalized.includes("401") || normalized.includes("403") || normalized.includes("unauthorized")) {
      metricsCollector.incrementPolymarketCounter("authFailures");
    }
    if (normalized.includes("429") || normalized.includes("rate limit")) {
      metricsCollector.incrementPolymarketCounter("rateLimitHits");
    }
  }

  private extractOrderId(result: unknown): string | undefined {
    if (typeof result === "string" && result.trim()) {
      return result.trim();
    }
    const record = this.toRecord(result);
    if (!record) {
      return undefined;
    }

    const direct = [record.orderID, record.orderId, record.order_id, record.id];
    for (const candidate of direct) {
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
      if (typeof candidate === "number" && Number.isFinite(candidate)) {
        return String(candidate);
      }
    }

    const nested = this.toRecord(record.result) || this.toRecord(record.data);
    if (!nested) {
      return undefined;
    }
    const nestedCandidates = [nested.orderID, nested.orderId, nested.order_id, nested.id];
    for (const candidate of nestedCandidates) {
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
      if (typeof candidate === "number" && Number.isFinite(candidate)) {
        return String(candidate);
      }
    }
    return undefined;
  }

  private extractSubmitError(result: unknown): string | undefined {
    const record = this.toRecord(result);
    if (!record) {
      return undefined;
    }
    const candidates = [record.error, record.message];
    for (const candidate of candidates) {
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
    }
    const nested = this.toRecord(record.result) || this.toRecord(record.data);
    if (!nested) {
      return undefined;
    }
    const nestedCandidates = [nested.error, nested.message];
    for (const candidate of nestedCandidates) {
      if (typeof candidate === "string" && candidate.trim()) {
        return candidate.trim();
      }
    }
    return undefined;
  }

  private extractApiErrorDetails(error: unknown): {
    message: string;
    name?: string;
    code?: string;
    status?: number;
    responseBody?: unknown;
  } {
    if (error instanceof Error) {
      const record = this.toRecord(error as unknown);
      const response = this.toRecord(record?.response);
      const body = this.scrubApiErrorBody(response?.data ?? response?.body ?? record?.data ?? record?.responseBody);
      const status =
        typeof response?.status === "number" ? response.status : typeof record?.status === "number" ? record.status : undefined;
      const code =
        typeof record?.code === "string"
          ? (record?.code as string)
          : typeof record?.errorCode === "string"
            ? (record?.errorCode as string)
            : undefined;
      return {
        message: error.message || String(error),
        name: error.name,
        code,
        status,
        responseBody: body,
      };
    }

    const raw = this.toRecord(error);
    return {
      message: typeof raw?.message === "string" ? raw.message : String(error),
      code: typeof raw?.code === "string" ? raw.code : undefined,
      status:
        typeof raw?.status === "number"
          ? raw.status
          : typeof raw?.response === "object" && raw?.response !== null && typeof (raw.response as { status?: unknown }).status === "number"
            ? (raw.response as { status: number }).status
            : undefined,
      responseBody: this.scrubApiErrorBody(raw?.response ?? raw?.data ?? raw),
    };
  }

  private isUnauthorizedApiError(details: { message: string; status?: number }): boolean {
    if (details.status === 401 || details.status === 403) {
      return true;
    }
    const text = (details.message || "").toLowerCase();
    return text.includes("unauthorized") || text.includes("invalid api key") || text.includes("invalid api");
  }

  private isInvalidSignatureError(details: { message: string; status?: number }): boolean {
    if (details.status !== undefined && details.status !== 400) {
      return false;
    }
    const text = (details.message || "").toLowerCase();
    return text.includes("invalid signature");
  }

  private async submitLimitOrderOnce(orderPayload: Record<string, unknown>): Promise<unknown> {
    const client = await getClobClient();
    const tokenId = String(orderPayload.tokenID);
    
    let tickSize = "0.01";
    let negRisk = false;

    try {
      // 1. Verifikasi Orderbook agar menghindari error saat posting
      await client.getOrderBook(tokenId);

      // 2. Jika aman, dapatkan konfigurasi tick & risk
      const [ts, nr] = await Promise.all([
        client.getTickSize(tokenId),
        client.getNegRisk(tokenId),
      ]);
      tickSize = (ts as any)?.minimum_tick_size ?? ts ?? "0.01";
      negRisk = nr ?? false;
    } catch (e: any) {
      const errStr = String(e?.response?.data?.error || e?.message || e);
      if (errStr.includes("the orderbook") && errStr.includes("does not exist")) {
        throw new Error(errStr);
      }
      logger.warn("Failed to fetch orderbook or tickSize/negRisk from API, using defaults", { tokenId, error: String(e) });
    }

    const orderOptions = { tickSize, negRisk };
    const originalPrice = Number(orderPayload.price);
    const tickDecimals = tickSize.includes(".") ? tickSize.split(".")[1].length : 0;
    const finalPrice = parseFloat(originalPrice.toFixed(tickDecimals));

    if (finalPrice !== originalPrice) {
      logger.warn("Price rounded to match tickSize limit", { originalPrice, finalPrice, tickSize, tokenId });
    }

    const finalPayload = {
      ...orderPayload,
      price: finalPrice,
    };

    const signedOrder = await client.createOrder(finalPayload as any, orderOptions as any);
    return client.postOrder(signedOrder as any, OrderType.GTC);
  }

  private async recoverCredentialsForAccount(accountRef: Pick<PolymarketAccount, "id">): Promise<void> {
    const result = await db.query<PolymarketAccount>("SELECT * FROM polymarket_accounts WHERE id = $1 LIMIT 1", [accountRef.id]);
    const account = result.rows[0] || null;
    if (!account) {
      throw new Error("Polymarket account untuk recovery tidak ditemukan.");
    }
    if (!config.WALLET_PRIVATE_KEY) {
      throw new Error("WALLET_PRIVATE_KEY belum diset untuk recover API key.");
    }

    const chainId = parseInt(config.POLYMARKET_CHAIN_ID, 137);
    const signer = new Wallet(config.WALLET_PRIVATE_KEY);
    const signatureCandidates: number[] = [1];

    let recoveredCreds: {
      key: string;
      secret: string;
      passphrase?: string;
    } | null = null;
    const recoveryErrors: string[] = [];
    for (const signatureType of signatureCandidates) {
      if (!account.funder_address) {
        continue;
      }

      try {
        const baseClient = new ClobClient({
          host: config.POLYMARKET_HOST,
          chain: chainId,
          signer,
          signatureType,
          funderAddress: account.funder_address || undefined,
        } as any);

        recoveredCreds = await (baseClient as any).createOrDeriveApiKey();
        await db.updatePolymarketAccountBySlug(account.account_slug, {
          signature_type: signatureType,
        });
        break;
      } catch (error) {
        const details = this.extractApiErrorDetails(error);
        recoveryErrors.push(`signatureType=${signatureType}: ${details.message}`);
      }
    }

    if (!recoveredCreds) {
      throw new Error(`Gagal recover API key untuk account ${account.account_slug}. Detail: ${recoveryErrors.join(" | ")}`);
    }

    await db.updatePolymarketAccountBySlug(account.account_slug, {
      api_key: recoveredCreds.key,
      api_secret: recoveredCreds.secret,
      api_passphrase: recoveredCreds.passphrase ?? "",
      credential_status: "valid",
      last_validated_at: new Date(),
      last_error_code: null,
    });

    logger.warn("Recovered Polymarket API credentials from signer", {
      accountId: account.id,
      accountSlug: account.account_slug,
      recoveredKeyPreview: `${String(recoveredCreds.key).slice(0, 8)}...`,
    });
  }

  private async realignSignatureContext(account: PolymarketAccount): Promise<void> {
    if (!config.WALLET_PRIVATE_KEY) {
      throw new Error("WALLET_PRIVATE_KEY belum diset untuk realign signature context.");
    }
    const signer = new Wallet(config.WALLET_PRIVATE_KEY);
    const currentType = account.signature_type !== null ? account.signature_type : 1;
    const nextSignatureType = currentType >= 2 ? 0 : currentType + 1;

    await db.updatePolymarketAccountBySlug(account.account_slug, {
      signature_type: nextSignatureType,
    });

    logger.warn("Polymarket signature context realigned", {
      accountId: account.id,
      accountSlug: account.account_slug,
      previousSignatureType: account.signature_type,
      newSignatureType: nextSignatureType,
      signerAddress: signer.address,
      funderAddress: account.funder_address || null,
    });
  }

  private scrubApiErrorBody(value: unknown): unknown {
    if (!value || typeof value !== "object") {
      return value;
    }
    if (Array.isArray(value)) {
      return value.slice(0, 50);
    }
    const record = value as Record<string, unknown>;
    const safe: Record<string, unknown> = {};

    for (const [key, v] of Object.entries(record)) {
      const lower = key.toLowerCase();
      if (
        lower.includes("secret") ||
        lower.includes("passphrase") ||
        lower.includes("signature") ||
        lower.includes("api_key") ||
        lower.includes("apikey") ||
        lower === "config" ||
        lower === "headers" ||
        lower === "request"
      ) {
        continue;
      }
      safe[key] = v;
    }
    return safe;
  }

  private extractResponseStatus(result: unknown): number | undefined {
    const record = this.toRecord(result);
    if (!record) {
      return undefined;
    }
    if (typeof record.status === "number") {
      return record.status;
    }
    const nested = this.toRecord(record.response);
    if (nested && typeof nested.status === "number") {
      return nested.status;
    }
    return undefined;
  }

  private toRecord(value: unknown): Record<string, any> | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return undefined;
    }
    return value as Record<string, any>;
  }

  private async reconcilePositionForOrder(orderRecord: Order, rawOrder: Record<string, any>): Promise<void> {
    if (!orderRecord.condition_id) {
      return;
    }

    const fillSize =
      typeof rawOrder.filled_size === "number"
        ? rawOrder.filled_size
        : orderRecord.filled_size > 0
          ? orderRecord.filled_size
          : orderRecord.size;
    const normalizedStatus = orderRecord.status === "filled" ? "open" : orderRecord.status;

    await db.upsertPositionFromOrder({
      orderId: orderRecord.id,
      marketId: orderRecord.condition_id,
      side: orderRecord.side,
      entryPrice: orderRecord.price,
      size: fillSize,
      status: normalizedStatus,
      marketRefId: orderRecord.market_id,
      conditionId: orderRecord.condition_id,
      tokenId: orderRecord.token_id,
      exitReason: normalizedStatus === "cancelled" ? "order_cancelled" : null,
    });
  }
}

export const orderExecutionService = new OrderExecutionService();
