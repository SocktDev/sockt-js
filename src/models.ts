export interface Tier {
  name: string;
  msats_per_second: number;
  sats_per_second: number;
  usd_cents_per_second: number;
  cost_per_minute_sats: number;
  cost_per_hour_sats: number;
  cost_per_day_sats: number;
  cost_per_hour_usd: number;
}

export interface PendingInvoice {
  bolt11: string;
  payment_hash: string;
  amount_msats: number;
  expires_at?: string;
}

export interface SandboxStatus {
  sandbox_id: string;
  status: string;
  tier: string;
  runtime: string;
  billing_method: string;
  template: string;
  consumed_msats: number;
  msats_per_second?: number;
  sats_per_second?: number;
  prepaid_balance_msats?: number;
  seconds_remaining?: number;
  warning_level?: string;
  next_poll_secs?: number;
  pending_invoice?: PendingInvoice;
  sandbox_token?: string;
  raw: Record<string, unknown>;
}

export interface Execution {
  execution_id: string;
  status: string;
  sandbox_id: string;
  command: string;
}

export interface ExecResult {
  execution_id: string;
  status: string;
  output: Array<{ stream: string; chunk: string }>;
  exit_code?: number;
  error?: string;
  pending_invoice?: PendingInvoice;
}

export function execStdout(result: ExecResult): string {
  return result.output
    .filter((c) => c.stream === "stdout")
    .map((c) => c.chunk)
    .join("");
}

export function execStderr(result: ExecResult): string {
  return result.output
    .filter((c) => c.stream === "stderr")
    .map((c) => c.chunk)
    .join("");
}

export interface FileEntry {
  name: string;
  size: number;
  mod_ts: number;
  is_dir: boolean;
}

export function parsePendingInvoice(data: Record<string, unknown> | undefined | null): PendingInvoice | undefined {
  if (!data) return undefined;
  const bolt11 = String(data.bolt11 ?? data.invoice ?? "");
  if (!bolt11) return undefined;
  return {
    bolt11,
    payment_hash: String(data.payment_hash ?? ""),
    amount_msats: Number(data.amount_msats ?? 0),
    expires_at: data.expires_at ? String(data.expires_at) : undefined,
  };
}

function extractPendingInvoice(data: Record<string, unknown>): PendingInvoice | undefined {
  const nested = parsePendingInvoice(data.pending_invoice as Record<string, unknown> | undefined);
  if (nested) return nested;
  const invoice = data.invoice;
  if (!invoice) return undefined;
  return {
    bolt11: String(invoice),
    payment_hash: String(data.payment_hash ?? ""),
    amount_msats: Number(data.amount_msats ?? 0),
    expires_at: data.expires_at ? String(data.expires_at) : undefined,
  };
}

export function parseSandboxStatus(data: Record<string, unknown>): SandboxStatus {
  return {
    sandbox_id: String(data.sandbox_id ?? ""),
    status: String(data.status ?? ""),
    tier: String(data.tier ?? ""),
    runtime: String(data.runtime ?? ""),
    billing_method: String(data.billing_method ?? ""),
    template: String(data.template ?? ""),
    consumed_msats: Number(data.consumed_msats ?? 0),
    msats_per_second: data.msats_per_second != null ? Number(data.msats_per_second) : undefined,
    sats_per_second: data.sats_per_second != null ? Number(data.sats_per_second) : undefined,
    prepaid_balance_msats: data.prepaid_balance_msats != null ? Number(data.prepaid_balance_msats) : undefined,
    seconds_remaining: data.seconds_remaining != null ? Number(data.seconds_remaining) : undefined,
    warning_level: data.warning_level ? String(data.warning_level) : undefined,
    next_poll_secs: data.next_poll_secs != null ? Number(data.next_poll_secs) : undefined,
    pending_invoice: extractPendingInvoice(data),
    sandbox_token: data.sandbox_token ? String(data.sandbox_token) : undefined,
    raw: data,
  };
}
