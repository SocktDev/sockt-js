import type { Sandbox } from "./sandbox.js";

export type ShellFrameType = "stdout" | "stderr" | "billing" | "low_balance" | "deposit_required" | "out_of_balance" | "error";

export interface ShellFrame {
  type: ShellFrameType;
  data?: string;
  [key: string]: unknown;
}

type FrameCallback = (frame: ShellFrame) => void;

async function getWebSocketImpl(): Promise<typeof WebSocket> {
  if (typeof globalThis.WebSocket !== "undefined") {
    return globalThis.WebSocket;
  }
  const { default: WS } = await import("ws");
  return WS as unknown as typeof WebSocket;
}

export class ShellSession {
  private sandbox: Sandbox;
  private ws: WebSocket | null = null;
  private listeners: Map<string, FrameCallback[]> = new Map();
  private frameListeners: FrameCallback[] = [];
  private pendingRecv: { resolve: (frame: ShellFrame) => void; reject: (err: Error) => void } | null = null;
  private frameQueue: ShellFrame[] = [];

  constructor(sandbox: Sandbox) {
    this.sandbox = sandbox;
  }

  async connect(): Promise<void> {
    const data = await this.sandbox._http.request("GET", `/v1/sandboxes/${this.sandbox.id}/shell-url`, {
      params: this.sandbox._params(),
    });
    const url = String(data.url);

    const WS = await getWebSocketImpl();
    this.ws = new WS(url);

    return new Promise<void>((resolve, reject) => {
      this.ws!.onopen = () => resolve();
      this.ws!.onerror = (ev) => reject(new Error(String((ev as ErrorEvent).message ?? "WebSocket error")));
      this.ws!.onmessage = (ev) => {
        const frame = JSON.parse(String(ev.data)) as ShellFrame;
        this.handleFrame(frame);
      };
      this.ws!.onclose = () => {
        if (this.pendingRecv) {
          this.pendingRecv.reject(new Error("WebSocket closed"));
          this.pendingRecv = null;
        }
      };
    });
  }

  close(): void {
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  send(text: string): void {
    this.ws!.send(JSON.stringify({ type: "input", data: text }));
  }

  sendLine(text: string): void {
    this.send(text + "\n");
  }

  resize(cols: number, rows: number): void {
    this.ws!.send(JSON.stringify({ type: "resize", cols, rows }));
  }

  recv(timeoutMs: number = 30_000): Promise<ShellFrame> {
    if (this.frameQueue.length > 0) {
      return Promise.resolve(this.frameQueue.shift()!);
    }
    return new Promise<ShellFrame>((resolve, reject) => {
      this.pendingRecv = { resolve, reject };
      const timer = setTimeout(() => {
        if (this.pendingRecv) {
          this.pendingRecv = null;
          reject(new Error("recv timeout"));
        }
      }, timeoutMs);
      const origResolve = resolve;
      this.pendingRecv.resolve = (frame: ShellFrame) => {
        clearTimeout(timer);
        origResolve(frame);
      };
    });
  }

  onFrame(callback: FrameCallback): void {
    this.frameListeners.push(callback);
  }

  on(event: ShellFrameType, callback: FrameCallback): void {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event)!.push(callback);
  }

  off(event: ShellFrameType, callback: FrameCallback): void {
    const cbs = this.listeners.get(event);
    if (!cbs) return;
    const idx = cbs.indexOf(callback);
    if (idx >= 0) cbs.splice(idx, 1);
  }

  private handleFrame(frame: ShellFrame): void {
    for (const cb of this.frameListeners) cb(frame);
    for (const cb of this.listeners.get(frame.type) ?? []) cb(frame);

    if (this.pendingRecv) {
      this.pendingRecv.resolve(frame);
      this.pendingRecv = null;
    } else {
      this.frameQueue.push(frame);
    }
  }
}
