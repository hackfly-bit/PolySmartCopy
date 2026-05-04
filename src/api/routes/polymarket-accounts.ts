import type { Request, Response } from "express";
import {
  AssetType,
  ClobClient,
  COLLATERAL_TOKEN_DECIMALS,
} from "@polymarket/clob-client-v2";
import { Wallet } from "ethers";
import { z } from "zod";
import { config } from "../../config/index.js";
import { db } from "../../infrastructure/database/index.js";
import { logger } from "../../infrastructure/logging/index.js";
import { polymarketAdapter } from "../../infrastructure/polymarket/client.js";
import { runtimeRolloutService } from "../../infrastructure/runtime/rollout-settings.js";

const createAccountSchema = z.object({
  name: z.string().min(1),
  accountSlug: z.string().min(1),
  walletAddress: z.string().optional(),
  funderAddress: z.string().optional(),
  signatureType: z.number().int().positive().optional(),
  apiKey: z.string().optional(),
  apiSecret: z.string().optional(),
  apiPassphrase: z.string().optional(),
  priority: z.number().int().optional(),
  credentialStatus: z.string().optional(),
  isActive: z.boolean().optional(),
  riskProfile: z.string().optional(),
  maxExposureUsd: z.number().optional(),
  maxOrderSize: z.number().optional(),
  cooldownSeconds: z.number().int().min(0).optional(),
  lastRotatedAt: z.string().datetime().nullable().optional(),
  cooldownUntil: z.string().datetime().nullable().optional(),
  authFailureCount: z.number().int().min(0).optional(),
  rateLimitHitCount: z.number().int().min(0).optional(),
  maxOpenPositions: z.number().int().min(0).optional(),
  maxOpenPositionsPerMarket: z.number().int().min(0).optional(),
  maxOrderSizeInUsd: z.number().optional(),
  dailyLimitMode: z.string().optional(),
  maxDailyLossPosition: z.number().optional(),
  maxDailyWinPosition: z.number().optional(),
});

const updateAccountSchema = z.object({
  name: z.string().min(1).optional(),
  walletAddress: z.string().nullable().optional(),
  funderAddress: z.string().nullable().optional(),
  signatureType: z.number().int().positive().optional(),
  apiKey: z.string().nullable().optional(),
  apiSecret: z.string().nullable().optional(),
  apiPassphrase: z.string().nullable().optional(),
  priority: z.number().int().optional(),
  credentialStatus: z.string().optional(),
  isActive: z.boolean().optional(),
  riskProfile: z.string().optional(),
  maxExposureUsd: z.number().optional(),
  maxOrderSize: z.number().optional(),
  cooldownSeconds: z.number().int().min(0).optional(),
  lastRotatedAt: z.string().datetime().nullable().optional(),
  cooldownUntil: z.string().datetime().nullable().optional(),
  authFailureCount: z.number().int().min(0).optional(),
  rateLimitHitCount: z.number().int().min(0).optional(),
  maxOpenPositions: z.number().int().min(0).optional(),
  maxOpenPositionsPerMarket: z.number().int().min(0).optional(),
  maxOrderSizeInUsd: z.number().optional(),
  dailyLimitMode: z.string().optional(),
  maxDailyLossPosition: z.number().optional(),
  maxDailyWinPosition: z.number().optional(),
  lastErrorCode: z.string().nullable().optional(),
});

const selectAccountSchema = z.object({
  account: z.string().min(1),
});

const rolloutSettingsSchema = z.object({
  executionMode: z.enum(["read-only", "dry-run", "live"]).optional(),
  decisionMode: z.enum(["manual", "llm", "hybrid"]).optional(),
  tradeProcessingEnabled: z.boolean().optional(),
  fusionProcessingEnabled: z.boolean().optional(),
  executionProcessingEnabled: z.boolean().optional(),
  orderSyncEnabled: z.boolean().optional(),
});

function getActor(req: Request): string {
  return req.header("x-actor") || "system";
}

function parseOptionalDate(value?: string | null): Date | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  return new Date(value);
}

function getAccountPolymarketClient(account: {
  api_key: string | null;
  api_secret: string | null;
  api_passphrase: string | null;
  funder_address?: string | null;
  signature_type?: number | null;
}) {
  if (!account.api_key || !account.api_secret) {
    return null;
  }
  if (!config.WALLET_PRIVATE_KEY) {
    return null;
  }

  const chain = Number.parseInt(config.POLYMARKET_CHAIN_ID, 10);
  const signer = new Wallet(config.WALLET_PRIVATE_KEY);
  const resolvedSignatureType = 1;

  return new ClobClient({
    host: config.POLYMARKET_HOST,
    chain,
    signer,
    signatureType: resolvedSignatureType,
    funderAddress: account.funder_address || undefined,
    creds: {
      key: account.api_key,
      secret: account.api_secret,
      passphrase: account.api_passphrase ?? "",
    },
  });
}

function getSigner(): Wallet | null {
  if (!config.WALLET_PRIVATE_KEY) return null;
  return new Wallet(config.WALLET_PRIVATE_KEY);
}

function getBaseClientWithSigner(account?: {
  funder_address?: string | null;
  signature_type?: number | null;
}): ClobClient | null {
  const signer = getSigner();
  if (!signer) return null;
  const chain = Number.parseInt(config.POLYMARKET_CHAIN_ID, 10);
  const resolvedSignatureType = 1;

  return new ClobClient({
    host: config.POLYMARKET_HOST,
    chain,
    signer,
    signatureType: resolvedSignatureType,
    funderAddress: account?.funder_address || undefined,
  });
}

function isUnauthorizedApiKeyError(error: unknown): boolean {
  const e = error as any;
  const status = e?.status ?? e?.response?.status;
  const text = String(
    e?.message || e?.response?.data?.error || "",
  ).toLowerCase();
  return (
    status === 401 ||
    text.includes("invalid api key") ||
    text.includes("unauthorized")
  );
}

function isUnauthorizedBalanceResponse(payload: unknown): boolean {
  const p = payload as any;
  const status = p?.status;
  const text = String(p?.error || "").toLowerCase();
  return (
    status === 401 ||
    text.includes("invalid api key") ||
    text.includes("unauthorized")
  );
}

function normalizeCollateralAmount(rawValue: string): number {
  const parsed = Number.parseFloat(rawValue);
  if (!Number.isFinite(parsed)) return 0;
  const divider = 10 ** COLLATERAL_TOKEN_DECIMALS;
  return parsed / divider;
}

async function getAccountOr404(accountSlug: string, res: Response) {
  const account = await db.getPolymarketAccountBySlug(accountSlug);
  if (!account) {
    res.status(404).json({ error: "Polymarket account not found" });
    return null;
  }
  return account;
}

export async function listPolymarketAccounts(
  req: Request,
  res: Response,
): Promise<void> {
  const accounts = await db.listPolymarketAccounts();
  res.json({ data: accounts });
}

export async function createPolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const parsed = createAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const created = await db.createPolymarketAccount({
    name: parsed.data.name,
    account_slug: parsed.data.accountSlug,
    wallet_address: parsed.data.walletAddress ?? null,
    funder_address: parsed.data.funderAddress ?? null,
    signature_type: parsed.data.signatureType ?? 1,
    api_key: parsed.data.apiKey ?? null,
    api_secret: parsed.data.apiSecret ?? null,
    api_passphrase: parsed.data.apiPassphrase ?? null,
    priority: parsed.data.priority ?? 100,
    credential_status: parsed.data.credentialStatus,
    is_active: parsed.data.isActive,
    risk_profile: parsed.data.riskProfile,
    max_exposure_usd: parsed.data.maxExposureUsd,
    max_order_size: parsed.data.maxOrderSize,
    cooldown_seconds: parsed.data.cooldownSeconds,
    last_rotated_at: parseOptionalDate(parsed.data.lastRotatedAt),
    cooldown_until: parseOptionalDate(parsed.data.cooldownUntil),
    auth_failure_count: parsed.data.authFailureCount,
    rate_limit_hit_count: parsed.data.rateLimitHitCount,
    max_open_positions: parsed.data.maxOpenPositions,
    max_open_positions_per_market: parsed.data.maxOpenPositionsPerMarket,
    max_order_size_in_usd: parsed.data.maxOrderSizeInUsd,
    daily_limit_mode: parsed.data.dailyLimitMode,
    max_daily_loss_position: parsed.data.maxDailyLossPosition,
    max_daily_win_position: parsed.data.maxDailyWinPosition,
  });

  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: created.id,
    action: "create",
    status: "success",
    actor: getActor(req),
    message: "Polymarket account created",
    context: { accountSlug: created.account_slug },
  });

  res.status(201).json({ data: created });
}

export async function getPolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;
  res.json({ data: account });
}

export async function updatePolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const parsed = updateAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const updated = await db.updatePolymarketAccountBySlug(account.account_slug, {
    name: parsed.data.name,
    wallet_address: parsed.data.walletAddress,
    funder_address: parsed.data.funderAddress,
    signature_type: parsed.data.signatureType,
    api_key: parsed.data.apiKey,
    api_secret: parsed.data.apiSecret,
    api_passphrase: parsed.data.apiPassphrase,
    priority: parsed.data.priority,
    credential_status: parsed.data.credentialStatus,
    is_active: parsed.data.isActive,
    risk_profile: parsed.data.riskProfile,
    max_exposure_usd: parsed.data.maxExposureUsd,
    max_order_size: parsed.data.maxOrderSize,
    cooldown_seconds: parsed.data.cooldownSeconds,
    cooldown_until: parseOptionalDate(parsed.data.cooldownUntil),
    auth_failure_count: parsed.data.authFailureCount,
    rate_limit_hit_count: parsed.data.rateLimitHitCount,
    max_open_positions: parsed.data.maxOpenPositions,
    max_open_positions_per_market: parsed.data.maxOpenPositionsPerMarket,
    max_order_size_in_usd: parsed.data.maxOrderSizeInUsd,
    daily_limit_mode: parsed.data.dailyLimitMode,
    max_daily_loss_position: parsed.data.maxDailyLossPosition,
    max_daily_win_position: parsed.data.maxDailyWinPosition,
    last_error_code: parsed.data.lastErrorCode,
    last_rotated_at: parseOptionalDate(parsed.data.lastRotatedAt),
  });

  if (!updated) {
    res.status(500).json({ error: "Failed to update account" });
    return;
  }

  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: updated.id,
    action: "update",
    status: "success",
    actor: getActor(req),
    message: "Polymarket account updated",
    context: { accountSlug: updated.account_slug },
  });

  res.json({ data: updated });
}

export async function validatePolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const hasCredentials = Boolean(
    account.api_key && account.api_secret && account.wallet_address,
  );

  if (
    account.api_passphrase == null &&
    account.api_key == null &&
    account.api_secret == null
  ) {
    const baseClient = getBaseClientWithSigner(account);
    if (!baseClient) {
      throw new Error(
        "WALLET_PRIVATE_KEY belum diset untuk derive ulang API key.",
      );
    }

    const recoveredCreds = await baseClient.createOrDeriveApiKey();
    logger.warn("Recovered Polymarket API key via signer", {
      accountSlug: account.account_slug,
      recoveredKeyPreview: `${recoveredCreds.key.slice(0, 8)}...`,
    });

    const recovered = await db.updatePolymarketAccountBySlug(
      account.account_slug,
      {
        api_key: recoveredCreds.key,
        api_secret: recoveredCreds.secret,
        api_passphrase: recoveredCreds.passphrase,
        credential_status: "valid",
        last_validated_at: new Date(),
        last_error_code: null,
      },
    );

    const retryClient = getAccountPolymarketClient({
      api_key: recovered?.api_key || recoveredCreds.key,
      api_secret: recovered?.api_secret || recoveredCreds.secret,
      api_passphrase: recovered?.api_passphrase || recoveredCreds.passphrase,
    });

    if (!retryClient) {
      throw new Error("Gagal membuat client retry setelah recover credential.");
    }

    res.status(200).json({ data: recovered });
    return;
  }

  const updated = await db.updatePolymarketAccountBySlug(account.account_slug, {
    credential_status: hasCredentials ? "valid" : "invalid",
    last_error_code: hasCredentials ? null : "MISSING_CREDENTIALS",
    last_validated_at: hasCredentials ? new Date() : null,
  });

  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: account.id,
    action: "validate",
    status: hasCredentials ? "success" : "error",
    actor: getActor(req),
    message: hasCredentials
      ? "Credential validation succeeded"
      : "Credential validation failed",
    context: { hasCredentials },
  });

  res.status(hasCredentials ? 200 : 422).json({
    valid: hasCredentials,
    data: updated,
    error: hasCredentials
      ? null
      : "Credential tidak lengkap (wallet/api key/api secret).",
  });
}

export async function rotatePolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const updated = await db.updatePolymarketAccountBySlug(account.account_slug, {
    credential_status: "rotated",
    last_rotated_at: new Date(),
    last_error_code: null,
  });

  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: account.id,
    action: "rotate",
    status: "success",
    actor: getActor(req),
    message: "Credential rotation marked",
    context: null,
  });

  res.json({ data: updated });
}

export async function revokePolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const updated = await db.updatePolymarketAccountBySlug(account.account_slug, {
    api_key: null,
    api_secret: null,
    api_passphrase: null,
    credential_status: "revoked",
    is_active: false,
  });

  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: account.id,
    action: "revoke",
    status: "success",
    actor: getActor(req),
    message: "Credential revoked",
    context: null,
  });

  res.json({ data: updated });
}

export async function deletePolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  try {
    const deleted = await db.deletePolymarketAccountBySlug(
      account.account_slug,
    );
    if (!deleted) {
      res.status(404).json({ error: "Polymarket account not found" });
      return;
    }

    await db.writePolymarketAccountAuditLog({
      polymarket_account_id: account.id,
      action: "delete",
      status: "success",
      actor: getActor(req),
      message: "Polymarket account deleted",
      context: { accountSlug: account.account_slug },
    });

    res.json({ success: true });
  } catch (error: any) {
    if (
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "23503"
    ) {
      res.status(409).json({
        error:
          "Akun tidak bisa dihapus karena masih dipakai oleh data transaksi/order.",
      });
      return;
    }
    throw error;
  }
}

export async function enableTrading(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const updated = await db.updatePolymarketAccountBySlug(account.account_slug, {
    is_active: true,
  });
  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: account.id,
    action: "enable_trading",
    status: "success",
    actor: getActor(req),
    message: "Trading enabled",
    context: null,
  });
  res.json({ data: updated });
}

export async function disableTrading(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const updated = await db.updatePolymarketAccountBySlug(account.account_slug, {
    is_active: false,
  });
  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: account.id,
    action: "disable_trading",
    status: "success",
    actor: getActor(req),
    message: "Trading disabled",
    context: null,
  });
  res.json({ data: updated });
}

export async function healthPolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  let serverTime: number | null = null;
  let clobUp = false;
  try {
    serverTime = await polymarketAdapter.getServerTime();
    clobUp = true;
  } catch {
    clobUp = false;
  }

  res.json({
    status: clobUp ? "ok" : "degraded",
    checks: {
      clob: clobUp ? "up" : "down",
      credential: account.credential_status,
      trading: account.is_active ? "enabled" : "disabled",
    },
    account: {
      accountSlug: account.account_slug,
      priority: account.priority,
      riskProfile: account.risk_profile,
      lastBalanceUsd: Number(account.last_balance_usd),
      lastBalanceRefreshedAt: account.last_balance_refreshed_at,
      lastValidatedAt: account.last_validated_at,
    },
    serverTime,
  });
}

export async function refreshPolymarketAccountBalance(
  req: Request,
  res: Response,
): Promise<void> {
  const account = await getAccountOr404(req.params.account, res);
  if (!account) return;

  const client = getAccountPolymarketClient(account);
  if (!client) {
    res.status(422).json({
      error:
        "Credential belum lengkap. Pastikan account punya API key/API secret dan server punya WALLET_PRIVATE_KEY untuk signer.",
      client: client,
    });
    return;
  }

  try {
    let allowance = await client.getBalanceAllowance({
      asset_type: AssetType.COLLATERAL,
    });
    logger.info("Polymarket balance API response", {
      accountSlug: account.account_slug,
      response: allowance,
    });

    if (isUnauthorizedBalanceResponse(allowance)) {
      throw {
        status: 401,
        message: String(
          (allowance as any)?.error || "Unauthorized/Invalid api key",
        ),
      };
    }

    if (!allowance || typeof allowance.balance !== "string") {
      throw new Error("Respons balance allowance tidak valid.");
    }

    // Auto-recover credential ketika API key akun invalid/revoked.
    // Alur: derive API key baru dari signer -> simpan ke DB -> retry 1x.
    if (allowance.balance === "" || allowance.allowance === "") {
      logger.warn(
        "Polymarket balance response empty, attempting credential recovery",
        {
          accountSlug: account.account_slug,
        },
      );
    }

    const safeBalance = normalizeCollateralAmount(allowance.balance);
    const safeAllowance = normalizeCollateralAmount(allowance.allowance);

    const updated = await db.updatePolymarketAccountBySlug(
      account.account_slug,
      {
        last_balance_usd: safeBalance,
        last_balance_refreshed_at: new Date(),
        last_error_code: null,
      },
    );

    await db.writePolymarketAccountAuditLog({
      polymarket_account_id: account.id,
      action: "refresh_balance",
      status: "success",
      actor: getActor(req),
      message: "Balance refreshed from Polymarket",
      context: { accountSlug: account.account_slug, balance: safeBalance },
    });

    res.json({
      data: updated,
      source: "polymarket",
      balance: safeBalance,
      allowance: safeAllowance,
      refreshedAt: new Date().toISOString(),
    });
  } catch (error: any) {
    if (isUnauthorizedApiKeyError(error)) {
      try {
        const baseClient = getBaseClientWithSigner(account);
        if (!baseClient) {
          throw new Error(
            "WALLET_PRIVATE_KEY belum diset untuk derive ulang API key.",
          );
        }

        const recoveredCreds = await baseClient.createOrDeriveApiKey();
        logger.warn("Recovered Polymarket API key via signer", {
          accountSlug: account.account_slug,
          recoveredKeyPreview: `${recoveredCreds.key.slice(0, 8)}...`,
        });

        const recovered = await db.updatePolymarketAccountBySlug(
          account.account_slug,
          {
            api_key: recoveredCreds.key,
            api_secret: recoveredCreds.secret,
            api_passphrase: recoveredCreds.passphrase,
            credential_status: "valid",
            last_validated_at: new Date(),
            last_error_code: null,
          },
        );

        const retryClient = getAccountPolymarketClient({
          api_key: recovered?.api_key || recoveredCreds.key,
          api_secret: recovered?.api_secret || recoveredCreds.secret,
          api_passphrase:
            recovered?.api_passphrase || recoveredCreds.passphrase,
        });

        if (!retryClient) {
          throw new Error(
            "Gagal membuat client retry setelah recover credential.",
          );
        }

        const retryAllowance = await retryClient.getBalanceAllowance({
          asset_type: AssetType.COLLATERAL,
        });

        logger.info("Polymarket balance API response (after recover)", {
          accountSlug: account.account_slug,
          response: retryAllowance,
        });

        if (isUnauthorizedBalanceResponse(retryAllowance)) {
          throw {
            status: 401,
            message: String(
              (retryAllowance as any)?.error || "Unauthorized/Invalid api key",
            ),
          };
        }

        if (!retryAllowance || typeof retryAllowance.balance !== "string") {
          throw new Error(
            "Respons balance allowance tidak valid setelah recover.",
          );
        }

        const retrySafeBalance = normalizeCollateralAmount(
          retryAllowance.balance,
        );
        const retrySafeAllowance = normalizeCollateralAmount(
          retryAllowance.allowance,
        );

        const updatedAfterRecover = await db.updatePolymarketAccountBySlug(
          account.account_slug,
          {
            last_balance_usd: retrySafeBalance,
            last_balance_refreshed_at: new Date(),
            last_error_code: null,
          },
        );

        await db.writePolymarketAccountAuditLog({
          polymarket_account_id: account.id,
          action: "refresh_balance_recovered",
          status: "success",
          actor: getActor(req),
          message: "Balance refreshed after API key recovery",
          context: {
            accountSlug: account.account_slug,
            balance: retrySafeBalance,
          },
        });

        res.json({
          data: updatedAfterRecover,
          source: "polymarket",
          recovered: true,
          balance: retrySafeBalance,
          allowance: retrySafeAllowance,
          refreshedAt: new Date().toISOString(),
        });
        return;
      } catch (recoverError: any) {
        logger.error("Credential recovery for balance refresh failed", {
          accountSlug: account.account_slug,
          error: String(recoverError?.message || recoverError),
        });
      }
    }

    logger.error("Failed to refresh balance from Polymarket", {
      accountSlug: account.account_slug,
      error: String(error?.message || error),
    });
    await db.updatePolymarketAccountBySlug(account.account_slug, {
      last_error_code: "BALANCE_REFRESH_FAILED",
    });
    res.status(502).json({
      error: `Gagal refresh balance dari Polymarket: ${String(error?.message || error)}`,
    });
  }
}

export async function selectActivePolymarketAccount(
  req: Request,
  res: Response,
): Promise<void> {
  const parsed = selectAccountSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  const selected = await db.setActivePolymarketAccount(parsed.data.account);
  if (!selected) {
    res.status(404).json({ error: "Polymarket account not found" });
    return;
  }

  await db.writePolymarketAccountAuditLog({
    polymarket_account_id: selected.id,
    action: "select_active",
    status: "success",
    actor: getActor(req),
    message: "Active account selected",
    context: { accountSlug: selected.account_slug },
  });

  res.json({ data: selected });
}

export async function getRolloutSettings(
  req: Request,
  res: Response,
): Promise<void> {
  const settings = await runtimeRolloutService.getSettings({
    forceRefresh: true,
  });
  res.json({ data: settings });
}

export async function updateRolloutSettings(
  req: Request,
  res: Response,
): Promise<void> {
  const parsed = rolloutSettingsSchema.safeParse(req.body);
  if (!parsed.success) {
    res
      .status(400)
      .json({ error: "Invalid payload", details: parsed.error.flatten() });
    return;
  }

  if (Object.keys(parsed.data).length === 0) {
    res.status(400).json({
      error:
        "Payload rollout kosong. Kirim minimal 1 field (executionMode / decisionMode / flags).",
    });
    return;
  }

  const updated = await runtimeRolloutService.updateSettings(parsed.data);
  await db.createExecutionLog(
    "ROLLOUT_SETTINGS_UPDATED",
    null,
    null,
    "rollout",
    "success",
    "Runtime rollout settings updated",
    { actor: getActor(req), patch: parsed.data, effective: updated },
    false,
  );

  res.json({ data: updated });
}

export async function resetRolloutSettings(
  req: Request,
  res: Response,
): Promise<void> {
  const reset = await runtimeRolloutService.resetSettings();
  await db.createExecutionLog(
    "ROLLOUT_SETTINGS_RESET",
    null,
    null,
    "rollout",
    "success",
    "Runtime rollout settings reset to database defaults",
    { actor: getActor(req), effective: reset },
    false,
  );

  res.json({ data: reset });
}
