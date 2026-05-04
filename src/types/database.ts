export interface ExecutionLog {
  id: number;
  stage: string;
  market_id: string | null;
  wallet_address: string | null;
  action: string | null;
  status: string;
  message: string | null;
  context: Record<string, any> | null;
  occurred_at: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  execution_time_ms: number | null;
  trade_executed: boolean | null;
}

export interface WalletTrade {
  id: number;
  wallet_id: number;
  market_id: string;
  side: string;
  price: number;
  size: number;
  traded_at: Date;
  created_at: Date | null;
  updated_at: Date | null;
  market_ref_id: number | null;
  condition_id: string | null;
  token_id: string | null;
}

export interface Order {
  id: number;
  position_id: number | null;
  market_id: number | null;
  condition_id: string | null;
  token_id: string | null;
  side: string;
  order_type: string;
  price: number;
  size: number;
  filled_size: number;
  status: string;
  polymarket_order_id: string | null;
  client_order_id: string | null;
  signature_type: number | null;
  funder_address: string | null;
  tx_hash: string | null;
  raw_request: Record<string, any> | null;
  raw_response: Record<string, any> | null;
  created_at: Date | null;
  updated_at: Date | null;
  polymarket_account_id: number | null;
  idempotency_key: string | null;
}

export interface Signal {
  id: number;
  market_id: string;
  direction: number;
  strength: number;
  wallet_id: number;
  created_at: Date | null;
  updated_at: Date | null;
  market_ref_id: number | null;
  condition_id: string | null;
  token_id: string | null;
}

export interface Wallet {
  id: number;
  address: string;
  weight: number;
  win_rate: number;
  roi: number;
  last_active: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  name: string;
  pnl: number;
}

export interface Market {
  id: number;
  condition_id: string;
  slug: string | null;
  question: string | null;
  description: string | null;
  active: boolean;
  closed: boolean;
  end_date: Date | null;
  minimum_tick_size: number | null;
  neg_risk: boolean;
  raw_payload: Record<string, any> | null;
  last_synced_at: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  title: string | null;
  category: string | null;
}

export interface MarketToken {
  id: number;
  market_id: number;
  token_id: string;
  outcome: string | null;
  is_yes: boolean;
  raw_payload: Record<string, any> | null;
  created_at: Date | null;
  updated_at: Date | null;
}

export interface PolymarketAccount {
  id: number;
  name: string;
  account_slug: string;
  wallet_address: string | null;
  funder_address: string | null;
  signature_type: number;
  env_key_name: string | null;
  api_key: string | null;
  api_secret: string | null;
  api_passphrase: string | null;
  credential_status: string;
  last_error_code: string | null;
  is_active: boolean;
  last_validated_at: Date | null;
  created_at: Date | null;
  updated_at: Date | null;
  priority: number;
  risk_profile: string;
  max_exposure_usd: number | null;
  max_order_size: number | null;
  cooldown_seconds: number;
  last_rotated_at: Date | null;
  cooldown_until: Date | null;
  auth_failure_count: number;
  rate_limit_hit_count: number;
  max_open_positions: number;
  max_open_positions_per_market: number;
  max_order_size_in_usd: number;
  daily_limit_mode: string;
  max_daily_loss_position: number;
  max_daily_win_position: number;
  last_balance_usd: number;
  last_balance_refreshed_at: Date | null;
}

export interface Position {
  id: number;
  market_id: string;
  side: string;
  entry_price: number;
  size: number;
  status: string;
  created_at: Date | null;
  updated_at: Date | null;
  market_ref_id: number | null;
  condition_id: string | null;
  token_id: string | null;
  order_id: number | null;
  closed_at: Date | null;
  exit_reason: string | null;
  closed_pnl_usd: number | null;
  outcome: string | null;
}

export interface PolymarketAccountAuditLog {
  id: number;
  polymarket_account_id: number;
  action: string;
  status: string;
  actor: string;
  message: string;
  context: Record<string, any> | null;
  occurred_at: Date;
  created_at: Date | null;
  updated_at: Date | null;
}

export interface SystemSetting {
  id: number;
  key: string;
  value: string | null;
  is_encrypted: boolean;
  created_at: Date | null;
  updated_at: Date | null;
}

export interface WebhookPayload {
  txHash: string;
  logIndex: string;
  market: string;
  side: 'BUY' | 'SELL';
  size: string;
  price: string;
  timestamp: number;
}
