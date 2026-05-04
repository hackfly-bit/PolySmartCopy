import { config } from '../../config/index.js';
import { db } from '../database/index.js';

export type ExecutionMode = 'read-only' | 'dry-run' | 'live';
export type DecisionMode = 'manual' | 'llm' | 'hybrid';

export interface RuntimeRolloutSettings {
  executionMode: ExecutionMode;
  decisionMode: DecisionMode;
  dryRun: boolean;
  isReadOnly: boolean;
  rollout: {
    tradeProcessingEnabled: boolean;
    fusionProcessingEnabled: boolean;
    executionProcessingEnabled: boolean;
    orderSyncEnabled: boolean;
  };
  source: 'env' | 'system_settings';
  loadedAt: string;
  storage: {
    table: 'system_settings';
    keys: {
      executionMode: string;
      decisionMode: string;
      tradeProcessingEnabled: string;
      fusionProcessingEnabled: string;
      executionProcessingEnabled: string;
      orderSyncEnabled: string;
    };
  };
}

export interface RuntimeRolloutPatch {
  executionMode?: ExecutionMode;
  decisionMode?: DecisionMode;
  tradeProcessingEnabled?: boolean;
  fusionProcessingEnabled?: boolean;
  executionProcessingEnabled?: boolean;
  orderSyncEnabled?: boolean;
}

const CACHE_TTL_MS = 3000;

const SETTINGS_KEYS = {
  executionMode: 'runtime_execution_mode',
  decisionMode: 'runtime_decision_mode',
  tradeProcessingEnabled: 'runtime_trade_processing_enabled',
  fusionProcessingEnabled: 'runtime_fusion_processing_enabled',
  executionProcessingEnabled: 'runtime_execution_processing_enabled',
  orderSyncEnabled: 'runtime_order_sync_enabled',
} as const;

const DEFAULT_SETTINGS = {
  executionMode: config.EXECUTION_MODE,
  decisionMode: config.DECISION_MODE,
  tradeProcessingEnabled: config.ENABLE_TRADE_PROCESSING,
  fusionProcessingEnabled: config.ENABLE_FUSION_PROCESSING,
  executionProcessingEnabled: config.ENABLE_EXECUTION_PROCESSING,
  orderSyncEnabled: config.ENABLE_ORDER_SYNC,
} as const;

class RuntimeRolloutService {
  private cache: RuntimeRolloutSettings | null = null;
  private cacheExpiresAt = 0;

  async getSettings(options?: { forceRefresh?: boolean }): Promise<RuntimeRolloutSettings> {
    const forceRefresh = options?.forceRefresh ?? false;
    if (!forceRefresh && this.cache && Date.now() < this.cacheExpiresAt) {
      return this.cache;
    }

    let rows = await db.getSystemSettings(Object.values(SETTINGS_KEYS));
    if (rows.length < Object.keys(SETTINGS_KEYS).length) {
      await this.seedDefaults({ overwrite: false });
      rows = await db.getSystemSettings(Object.values(SETTINGS_KEYS));
    }
    const map = new Map(rows.map((row) => [row.key, row.value]));

    const settings: RuntimeRolloutSettings = {
      executionMode: this.parseExecutionMode(map.get(SETTINGS_KEYS.executionMode)),
      decisionMode: this.parseDecisionMode(map.get(SETTINGS_KEYS.decisionMode)),
      dryRun: false,
      isReadOnly: false,
      rollout: {
        tradeProcessingEnabled: this.parseBoolean(
          map.get(SETTINGS_KEYS.tradeProcessingEnabled),
          config.ENABLE_TRADE_PROCESSING
        ),
        fusionProcessingEnabled: this.parseBoolean(
          map.get(SETTINGS_KEYS.fusionProcessingEnabled),
          config.ENABLE_FUSION_PROCESSING
        ),
        executionProcessingEnabled: this.parseBoolean(
          map.get(SETTINGS_KEYS.executionProcessingEnabled),
          config.ENABLE_EXECUTION_PROCESSING
        ),
        orderSyncEnabled: this.parseBoolean(
          map.get(SETTINGS_KEYS.orderSyncEnabled),
          config.ENABLE_ORDER_SYNC
        ),
      },
      source: 'system_settings',
      loadedAt: new Date().toISOString(),
      storage: {
        table: 'system_settings',
        keys: {
          executionMode: SETTINGS_KEYS.executionMode,
          decisionMode: SETTINGS_KEYS.decisionMode,
          tradeProcessingEnabled: SETTINGS_KEYS.tradeProcessingEnabled,
          fusionProcessingEnabled: SETTINGS_KEYS.fusionProcessingEnabled,
          executionProcessingEnabled: SETTINGS_KEYS.executionProcessingEnabled,
          orderSyncEnabled: SETTINGS_KEYS.orderSyncEnabled,
        },
      },
    };

    settings.dryRun = settings.executionMode === 'dry-run';
    settings.isReadOnly = settings.executionMode === 'read-only';

    this.cache = settings;
    this.cacheExpiresAt = Date.now() + CACHE_TTL_MS;

    return settings;
  }

  async updateSettings(patch: RuntimeRolloutPatch): Promise<RuntimeRolloutSettings> {
    const updates: Array<Promise<unknown>> = [];

    if (patch.executionMode !== undefined) {
      updates.push(db.setSystemSetting(SETTINGS_KEYS.executionMode, patch.executionMode));
    }
    if (patch.decisionMode !== undefined) {
      updates.push(db.setSystemSetting(SETTINGS_KEYS.decisionMode, patch.decisionMode));
    }
    if (patch.tradeProcessingEnabled !== undefined) {
      updates.push(db.setSystemSetting(SETTINGS_KEYS.tradeProcessingEnabled, String(patch.tradeProcessingEnabled)));
    }
    if (patch.fusionProcessingEnabled !== undefined) {
      updates.push(db.setSystemSetting(SETTINGS_KEYS.fusionProcessingEnabled, String(patch.fusionProcessingEnabled)));
    }
    if (patch.executionProcessingEnabled !== undefined) {
      updates.push(db.setSystemSetting(SETTINGS_KEYS.executionProcessingEnabled, String(patch.executionProcessingEnabled)));
    }
    if (patch.orderSyncEnabled !== undefined) {
      updates.push(db.setSystemSetting(SETTINGS_KEYS.orderSyncEnabled, String(patch.orderSyncEnabled)));
    }

    if (updates.length > 0) {
      await Promise.all(updates);
    }

    return this.getSettings({ forceRefresh: true });
  }

  async resetSettings(): Promise<RuntimeRolloutSettings> {
    await this.seedDefaults({ overwrite: true });
    return this.getSettings({ forceRefresh: true });
  }

  private parseExecutionMode(value: string | null | undefined): ExecutionMode {
    if (value === 'read-only' || value === 'dry-run' || value === 'live') {
      return value;
    }
    return config.EXECUTION_MODE;
  }

  private parseDecisionMode(value: string | null | undefined): DecisionMode {
    if (value === 'manual' || value === 'llm' || value === 'hybrid') {
      return value;
    }
    return config.DECISION_MODE;
  }

  private parseBoolean(value: string | null | undefined, fallback: boolean): boolean {
    if (value === 'true') {
      return true;
    }
    if (value === 'false') {
      return false;
    }
    return fallback;
  }

  private async seedDefaults(options: { overwrite: boolean }): Promise<void> {
    const entries: Array<[string, string]> = [
      [SETTINGS_KEYS.executionMode, DEFAULT_SETTINGS.executionMode],
      [SETTINGS_KEYS.decisionMode, DEFAULT_SETTINGS.decisionMode],
      [SETTINGS_KEYS.tradeProcessingEnabled, String(DEFAULT_SETTINGS.tradeProcessingEnabled)],
      [SETTINGS_KEYS.fusionProcessingEnabled, String(DEFAULT_SETTINGS.fusionProcessingEnabled)],
      [SETTINGS_KEYS.executionProcessingEnabled, String(DEFAULT_SETTINGS.executionProcessingEnabled)],
      [SETTINGS_KEYS.orderSyncEnabled, String(DEFAULT_SETTINGS.orderSyncEnabled)],
    ];

    if (options.overwrite) {
      await Promise.all(entries.map(([key, value]) => db.setSystemSetting(key, value)));
      return;
    }

    const existingRows = await db.getSystemSettings(entries.map(([key]) => key));
    const existingKeys = new Set(existingRows.map((row) => row.key));
    const missingEntries = entries.filter(([key]) => !existingKeys.has(key));
    if (missingEntries.length === 0) return;

    await Promise.all(missingEntries.map(([key, value]) => db.setSystemSetting(key, value)));
  }
}

export const runtimeRolloutService = new RuntimeRolloutService();
