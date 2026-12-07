import WebSocket from "ws";

export type CdpEventHandler = (params: Record<string, unknown>) => void;

interface PendingCall {
  resolve: (result: Record<string, unknown>) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class CdpClient {
  private ws: WebSocket | null = null;
  private nextId = 1;
  private readonly pending = new Map<number, PendingCall>();
  private readonly listeners = new Map<string, Set<CdpEventHandler>>();
  private readonly closeListeners = new Set<() => void>();
  private closed = false;

  async connect(wsUrl: string, timeoutMs = 10_000): Promise<void> {
    this.closed = false;
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(wsUrl);
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        reject(new Error(`Timed out connecting to CDP target ${wsUrl}`));
      }, timeoutMs);

      ws.once("open", () => {
        clearTimeout(timer);
        this.ws = ws;
        this.bindSocket(ws);
        resolve();
      });

      ws.once("error", (err) => {
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      });
    });
  }

  private bindSocket(ws: WebSocket): void {
    ws.on("message", (raw) => {
      let msg: {
        id?: number;
        method?: string;
        params?: Record<string, unknown>;
        result?: Record<string, unknown>;
        error?: { code?: number; message?: string };
      };
      try {
        msg = JSON.parse(raw.toString("utf8"));
      } catch {
        return;
      }

      if (typeof msg.id === "number") {
        const entry = this.pending.get(msg.id);
        if (!entry) return;
        clearTimeout(entry.timer);
        this.pending.delete(msg.id);
        if (msg.error) {
          entry.reject(
            new Error(
              `CDP error (${msg.error.code ?? "unknown"}): ${msg.error.message ?? "request failed"}`,
            ),
          );
        } else {
          entry.resolve(msg.result ?? {});
        }
        return;
      }

      if (typeof msg.method === "string") {
        const set = this.listeners.get(msg.method);
        if (set) {
          const params = msg.params ?? {};
          for (const handler of set) {
            try {
              handler(params);
            } catch {
              // keep dispatching other handlers
            }
          }
        }
      }
    });

    ws.on("close", () => {
      this.rejectAllPending("CDP WebSocket closed");
      this.ws = null;
      for (const cb of this.closeListeners) {
        try {
          cb();
        } catch {
          // ignore
        }
      }
    });

    ws.on("error", () => {
      // close event handles cleanup
    });
  }

  private rejectAllPending(message: string): void {
    for (const [id, entry] of this.pending.entries()) {
      clearTimeout(entry.timer);
      this.pending.delete(id);
      entry.reject(new Error(message));
    }
  }

  isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  send(
    method: string,
    params: Record<string, unknown> = {},
    timeoutMs = 15_000,
  ): Promise<Record<string, unknown>> {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error(`CDP client is not connected (method: ${method})`));
    }
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP call timed out: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.ws!.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  on(event: string, handler: CdpEventHandler): () => void {
    let set = this.listeners.get(event);
    if (!set) {
      set = new Set();
      this.listeners.set(event, set);
    }
    set.add(handler);
    return () => {
      set?.delete(handler);
    };
  }

  onClose(handler: () => void): () => void {
    this.closeListeners.add(handler);
    return () => {
      this.closeListeners.delete(handler);
    };
  }

  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.rejectAllPending("CDP client closed");
    const ws = this.ws;
    this.ws = null;
    if (!ws) return;
    if (ws.readyState === WebSocket.CLOSED) return;
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        try {
          ws.terminate();
        } catch {
          // ignore
        }
        resolve();
      }, 1000);
      ws.once("close", () => {
        clearTimeout(timer);
        resolve();
      });
      try {
        ws.close();
      } catch {
        clearTimeout(timer);
        resolve();
      }
    });
  }
}
