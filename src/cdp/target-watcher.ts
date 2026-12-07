export interface CdpTargetInfo {
  id: string;
  type: string;
  title?: string;
  url?: string;
  webSocketDebuggerUrl?: string;
}

export function pickMainPageTarget(targets: CdpTargetInfo[]): CdpTargetInfo | null {
  const candidates = targets.filter((t) => {
    if (t.type !== "page") return false;
    if (!t.webSocketDebuggerUrl) return false;
    const url = (t.url ?? "").toLowerCase();
    if (!url || url === "about:blank") return false;
    if (url.startsWith("devtools://")) return false;
    if (url.startsWith("chrome-extension://")) return false;
    return true;
  });

  if (candidates.length === 0) return null;

  const preferred = candidates.find((t) => {
    const title = (t.title ?? "").toLowerCase();
    const url = (t.url ?? "").toLowerCase();
    return (
      title.includes("codex") ||
      title.includes("chatgpt") ||
      url.startsWith("app://") ||
      url.includes("chatgpt.com")
    );
  });

  return preferred ?? candidates[0]!;
}

export async function listCdpTargets(
  cdpPort: number,
  timeoutMs = 2000,
): Promise<CdpTargetInfo[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json`, {
      signal: controller.signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    return Array.isArray(data) ? (data as CdpTargetInfo[]) : [];
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export interface TargetWatcherOptions {
  cdpPort: number;
  pollIntervalMs?: number;
  onTargetAvailable: (target: CdpTargetInfo) => Promise<void> | void;
  onTargetLost?: () => void;
}

export class TargetWatcher {
  private timer: ReturnType<typeof setInterval> | null = null;
  private activeTargetId: string | null = null;
  private polling = false;
  private stopped = false;

  constructor(private readonly opts: TargetWatcherOptions) {}

  start(): void {
    this.stopped = false;
    const interval = this.opts.pollIntervalMs ?? 1500;
    void this.pollOnce();
    this.timer = setInterval(() => {
      void this.pollOnce();
    }, interval);
  }

  stop(): void {
    this.stopped = true;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.activeTargetId = null;
  }

  notifyDisconnected(): void {
    if (this.activeTargetId !== null) {
      this.activeTargetId = null;
      this.opts.onTargetLost?.();
    }
  }

  private async pollOnce(): Promise<void> {
    if (this.polling || this.stopped) return;
    this.polling = true;
    try {
      const targets = await listCdpTargets(this.opts.cdpPort);
      const picked = pickMainPageTarget(targets);

      if (!picked) {
        if (this.activeTargetId !== null) {
          this.activeTargetId = null;
          this.opts.onTargetLost?.();
        }
        return;
      }

      if (picked.id !== this.activeTargetId) {
        if (this.activeTargetId !== null) {
          this.opts.onTargetLost?.();
          this.activeTargetId = null;
        }
        await this.opts.onTargetAvailable(picked);
        if (!this.stopped) {
          this.activeTargetId = picked.id;
        }
      }
    } catch {
      // ignore transient poll failures
    } finally {
      this.polling = false;
    }
  }
}
