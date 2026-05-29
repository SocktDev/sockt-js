import { POD_STARTING_BACKOFF_MS, POD_STARTING_MAX_RETRIES } from "./constants.js";
import { HostUnreachableError, raiseForStatus } from "./errors.js";

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class HttpClient {
  private baseUrl: string;
  private timeoutMs: number;
  private authHeader: string | undefined;

  constructor(baseUrl: string, timeoutMs: number, authHeader?: string) {
    this.baseUrl = baseUrl.replace(/\/+$/, "");
    this.timeoutMs = timeoutMs;
    this.authHeader = authHeader;
  }

  async request(
    method: string,
    path: string,
    opts?: {
      body?: unknown;
      params?: Record<string, string>;
      extraHeaders?: Record<string, string>;
    },
  ): Promise<Record<string, unknown>> {
    let url = this.baseUrl + path;
    if (opts?.params) {
      const sp = new URLSearchParams(opts.params);
      url += (url.includes("?") ? "&" : "?") + sp.toString();
    }

    const headers: Record<string, string> = {
      "Content-Type": "application/json",
      ...(opts?.extraHeaders ?? {}),
    };
    if (this.authHeader) {
      headers["Authorization"] = this.authHeader;
    }

    const fetchOpts: RequestInit = { method, headers };
    if (opts?.body !== undefined && method !== "GET") {
      fetchOpts.body = JSON.stringify(opts.body);
    }

    let resp: Response | undefined;

    for (let attempt = 0; attempt <= POD_STARTING_MAX_RETRIES; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), this.timeoutMs);
      fetchOpts.signal = controller.signal;

      try {
        resp = await fetch(url, fetchOpts);
      } catch (err: unknown) {
        clearTimeout(timer);
        const msg = err instanceof Error ? err.message : String(err);
        throw new HostUnreachableError(msg, { slug: "connection_error" });
      }
      clearTimeout(timer);

      if (resp.status === 503 && attempt < POD_STARTING_MAX_RETRIES) {
        const text = await resp.text();
        if (text.toLowerCase().includes("pod_starting") || text.toLowerCase().includes("starting")) {
          await sleep(POD_STARTING_BACKOFF_MS);
          continue;
        }
        const body = tryParseJson(text);
        raiseForStatus(resp.status, body);
      }
      break;
    }

    if (!resp) {
      throw new HostUnreachableError("no response", { slug: "connection_error" });
    }

    if (resp.status === 204) return {};

    const text = await resp.text();
    const body = tryParseJson(text);
    raiseForStatus(resp.status, body);
    return body ?? {};
  }
}

function tryParseJson(text: string): Record<string, unknown> | null {
  try {
    const parsed = JSON.parse(text);
    return typeof parsed === "object" && parsed !== null ? parsed : null;
  } catch {
    return null;
  }
}
