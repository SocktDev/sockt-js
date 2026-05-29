import type { ComputeClient } from "./client.js";
import { DEFAULT_POLL_INTERVAL_MS, DEFAULT_WAIT_POLL_INTERVAL_MS, DEFAULT_WAIT_TIMEOUT_MS } from "./constants.js";
import { SandboxNotRunningError } from "./errors.js";
import type { ExecResult, Execution, FileEntry, PendingInvoice, SandboxStatus } from "./models.js";
import { parsePendingInvoice, parseSandboxStatus } from "./models.js";
import { ShellSession } from "./shell.js";

export type LightningEvent = "pending_invoice" | "low_balance" | "out_of_balance";
type EventCallback = (data: unknown) => void;

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class Sandbox {
  readonly id: string;
  private _client: ComputeClient;
  private _token: string | undefined;
  private _status: SandboxStatus | undefined;
  private _listeners: Map<string, EventCallback[]> = new Map();

  private constructor(client: ComputeClient, sandboxId: string, token?: string) {
    this._client = client;
    this.id = sandboxId;
    this._token = token || undefined;
  }

  /** @internal */
  static _fromCreate(client: ComputeClient, sandboxId: string, token: string, raw: Record<string, unknown>): Sandbox {
    const sb = new Sandbox(client, sandboxId, token);
    sb._status = parseSandboxStatus(raw);
    return sb;
  }

  /** @internal */
  static async _fromClient(client: ComputeClient, sandboxId: string): Promise<Sandbox> {
    const sb = new Sandbox(client, sandboxId, client._sandboxToken || undefined);
    await sb.refreshStatus();
    return sb;
  }

  get status(): string {
    return this._status?.status ?? "";
  }

  get pendingInvoice(): PendingInvoice | undefined {
    return this._status?.pending_invoice;
  }

  /** @internal */
  get _http() {
    return this._client._http;
  }

  /** @internal */
  _params(): Record<string, string> | undefined {
    if (this._token) return { sandbox_token: this._token };
    return undefined;
  }

  private fireEvent(event: string, data: unknown): void {
    for (const cb of this._listeners.get(event) ?? []) {
      cb(data);
    }
  }

  private checkEvents(status: SandboxStatus): void {
    if (status.pending_invoice) this.fireEvent("pending_invoice", status.pending_invoice);
    if (status.warning_level === "low_balance") this.fireEvent("low_balance", status.raw);
    if (status.warning_level === "out_of_balance") this.fireEvent("out_of_balance", status.raw);
  }

  // --- Core REST wrappers ---

  async exec(command: string, opts?: { workingDir?: string; timeoutMs?: number }): Promise<Execution> {
    const body: Record<string, unknown> = { command };
    if (opts?.workingDir) body.working_dir = opts.workingDir;
    if (opts?.timeoutMs != null) body.timeout_ms = opts.timeoutMs;
    const data = await this._http.request("POST", `/v1/sandboxes/${this.id}/exec`, { body, params: this._params() });
    return {
      execution_id: String(data.execution_id),
      status: String(data.status ?? "running"),
      sandbox_id: String(data.sandbox_id ?? this.id),
      command: String(data.command ?? command),
    };
  }

  async execResult(executionId: string): Promise<ExecResult> {
    const data = await this._http.request("GET", `/v1/executions/${executionId}`, { params: this._params() });
    const pi = parsePendingInvoice(data.pending_invoice as Record<string, unknown> | undefined);
    if (pi) this.fireEvent("pending_invoice", pi);
    const rawOutput = data.output ?? data.chunks;
    const output = Array.isArray(rawOutput)
      ? (rawOutput as Array<{ stream: string; chunk: string }>)
      : [];
    const exitRaw = data.exit_code ?? data.exitCode;
    return {
      execution_id: String(data.execution_id ?? executionId),
      status: String(data.status ?? "running"),
      output,
      exit_code: exitRaw != null ? Number(exitRaw) : undefined,
      error: data.error ? String(data.error) : undefined,
      pending_invoice: pi,
    };
  }

  async execCancel(executionId: string): Promise<void> {
    await this._http.request("DELETE", `/v1/executions/${executionId}`, { params: this._params() });
  }

  async writeFile(path: string, content: string, opts?: { encoding?: string; createDirs?: boolean }): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = {
      path,
      content,
      encoding: opts?.encoding ?? "utf8",
      create_dirs: opts?.createDirs ?? true,
    };
    return this._http.request("POST", `/v1/sandboxes/${this.id}/files/write`, { body, params: this._params() });
  }

  async readFile(path: string, opts?: { encoding?: string; maxBytes?: number }): Promise<string> {
    const body: Record<string, unknown> = { path, encoding: opts?.encoding ?? "utf8" };
    if (opts?.maxBytes != null) body.max_bytes = opts.maxBytes;
    const data = await this._http.request("POST", `/v1/sandboxes/${this.id}/files/read`, { body, params: this._params() });
    if ((opts?.encoding ?? "utf8") === "base64") return String(data.content_b64 ?? "");
    return String(data.content ?? "");
  }

  async listFiles(path?: string, opts?: { recursive?: boolean; maxDepth?: number }): Promise<FileEntry[]> {
    const params: Record<string, string> = { ...(this._params() ?? {}), path: path ?? "." };
    if (opts?.recursive) params.recursive = "true";
    if (opts?.maxDepth != null) params.max_depth = String(opts.maxDepth);
    const data = await this._http.request("GET", `/v1/sandboxes/${this.id}/files`, { params });
    const entries = (data.entries as Array<Record<string, unknown>>) ?? [];
    return entries.map((e) => ({
      name: String(e.name ?? ""),
      size: Number(e.size ?? 0),
      mod_ts: Number(e.mod_ts ?? 0),
      is_dir: Boolean(e.is_dir),
    }));
  }

  async refreshStatus(): Promise<SandboxStatus> {
    const data = await this._http.request("GET", `/v1/sandboxes/${this.id}`, { params: this._params() });
    this._status = parseSandboxStatus(data);
    if (!this._token && this._status.sandbox_token) {
      this._token = this._status.sandbox_token;
    }
    this.checkEvents(this._status);
    return this._status;
  }

  async pause(): Promise<void> {
    await this._http.request("POST", `/v1/sandboxes/${this.id}/pause`, { body: {}, params: this._params() });
  }

  async resume(): Promise<void> {
    await this._http.request("POST", `/v1/sandboxes/${this.id}/resume`, { body: {}, params: this._params() });
  }

  async terminate(opts?: { lightningAddress?: string }): Promise<Record<string, unknown>> {
    const body: Record<string, unknown> = {};
    if (opts?.lightningAddress) body.lightning_address = opts.lightningAddress;
    return this._http.request("DELETE", `/v1/sandboxes/${this.id}`, { body, params: this._params() });
  }

  // --- Convenience helpers ---

  async execSync(command: string, opts?: { workingDir?: string; timeoutMs?: number; pollIntervalMs?: number }): Promise<ExecResult> {
    const execution = await this.exec(command, { workingDir: opts?.workingDir, timeoutMs: opts?.timeoutMs });
    const interval = opts?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS;
    while (true) {
      const result = await this.execResult(execution.execution_id);
      if (result.status === "failed" || result.status === "cancelled") {
        return result;
      }
      if (result.status === "completed" && result.exit_code != null) {
        return result;
      }
      await sleep(interval);
    }
  }

  async waitUntilRunning(opts?: { timeoutMs?: number; pollIntervalMs?: number }): Promise<void> {
    const timeout = opts?.timeoutMs ?? DEFAULT_WAIT_TIMEOUT_MS;
    const interval = opts?.pollIntervalMs ?? DEFAULT_WAIT_POLL_INTERVAL_MS;
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
      const status = await this.refreshStatus();
      if (status.status === "running") return;
      if (status.status === "terminated" || status.status === "failed") {
        throw new SandboxNotRunningError(`Sandbox is ${status.status}`, { slug: "sandbox_not_running" });
      }
      await sleep(interval);
    }
    throw new SandboxNotRunningError("Timed out waiting for sandbox to start", { slug: "timeout" });
  }

  // --- Shell ---

  shell(): ShellSession {
    return new ShellSession(this);
  }

  // --- Event hooks ---

  on(event: LightningEvent, callback: EventCallback): void {
    if (!this._listeners.has(event)) this._listeners.set(event, []);
    this._listeners.get(event)!.push(callback);
  }

  off(event: LightningEvent, callback: EventCallback): void {
    const cbs = this._listeners.get(event);
    if (!cbs) return;
    const idx = cbs.indexOf(callback);
    if (idx >= 0) cbs.splice(idx, 1);
  }
}
