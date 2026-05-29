import { DEFAULT_BASE_URL, DEFAULT_TIMEOUT_MS } from "./constants.js";
import { HttpClient } from "./http.js";
import type { Tier } from "./models.js";
import { Sandbox } from "./sandbox.js";

export interface ComputeClientOptions {
  apiKey?: string;
  sandboxToken?: string;
  baseUrl?: string;
  timeoutMs?: number;
}

function getEnv(key: string): string {
  if (typeof globalThis.process !== "undefined" && globalThis.process.env) {
    return globalThis.process.env[key] ?? "";
  }
  return "";
}

export class ComputeClient {
  /** @internal */
  _http: HttpClient;
  /** @internal */
  _sandboxToken: string;

  private apiKey: string;

  constructor(opts?: ComputeClientOptions) {
    this.apiKey = opts?.apiKey ?? getEnv("SOCKT_API_KEY");
    this._sandboxToken = opts?.sandboxToken ?? getEnv("SOCKT_SANDBOX_TOKEN");
    const baseUrl = (opts?.baseUrl ?? (getEnv("SOCKT_API_URL") || DEFAULT_BASE_URL)).replace(/\/+$/, "");
    const timeoutMs = opts?.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    let authHeader: string | undefined;
    if (this.apiKey) {
      authHeader = `Bearer ${this.apiKey}`;
    } else if (this._sandboxToken) {
      authHeader = `Bearer ${this._sandboxToken}`;
    }

    this._http = new HttpClient(baseUrl, timeoutMs, authHeader);
  }

  async listTiers(): Promise<Tier[]> {
    const data = await this._http.request("GET", "/v1/sandboxes/tiers");
    const tiers = (data.tiers as Array<Record<string, unknown>>) ?? [];
    return tiers.map((t) => ({
      name: String(t.tier ?? ""),
      msats_per_second: Number(t.msats_per_second ?? 0),
      sats_per_second: Number(t.sats_per_second ?? 0),
      usd_cents_per_second: Number(t.usd_cents_per_second ?? 0),
      cost_per_minute_sats: Number(t.cost_per_minute_sats ?? 0),
      cost_per_hour_sats: Number(t.cost_per_hour_sats ?? 0),
      cost_per_day_sats: Number(t.cost_per_day_sats ?? 0),
      cost_per_hour_usd: Number(t.cost_per_hour_usd ?? 0),
    }));
  }

  async createSandbox(opts: {
    tier: string;
    billingMethod?: string;
    prepaidSats?: number;
    initialCreditsCents?: number;
    label?: string;
  }): Promise<Sandbox> {
    const body: Record<string, unknown> = { tier: opts.tier };
    if (opts.billingMethod) body.billing_method = opts.billingMethod;
    if (opts.prepaidSats != null) body.prepaid_sats = opts.prepaidSats;
    if (opts.initialCreditsCents != null) body.initial_credits_cents = opts.initialCreditsCents;
    if (opts.label) body.label = opts.label;

    const data = await this._http.request("POST", "/v1/sandboxes", { body });
    const sandboxId = String(data.sandbox_id ?? data.ID ?? "");
    const token = data.sandbox_token ? String(data.sandbox_token) : this._sandboxToken || undefined;
    return Sandbox._fromCreate(this, sandboxId, token ?? "", data);
  }

  async getSandbox(sandboxId: string): Promise<Sandbox> {
    return Sandbox._fromClient(this, sandboxId);
  }
}
