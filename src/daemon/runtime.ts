import { spawn } from "node:child_process";
import * as fsSync from "node:fs";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getConfigDir } from "../core/settings-store";

export interface RuntimeState {
  pid: number;
  daemonPort: number;
  cdpPort: number | null;
  token: string;
  mode: "cdp" | "browser";
  startedAt: string;
}

export function getRuntimeFilePath(configDir: string = getConfigDir()): string {
  return path.join(configDir, "runtime.json");
}

export function getDaemonLogPath(configDir: string = getConfigDir()): string {
  return path.join(configDir, "daemon.log");
}

export async function readRuntimeState(
  configDir: string = getConfigDir(),
): Promise<RuntimeState | null> {
  try {
    const raw = await fs.readFile(getRuntimeFilePath(configDir), "utf8");
    const parsed = JSON.parse(raw) as Partial<RuntimeState>;
    if (
      typeof parsed.pid === "number" &&
      typeof parsed.daemonPort === "number" &&
      typeof parsed.token === "string" &&
      parsed.token.length > 0
    ) {
      return {
        pid: parsed.pid,
        daemonPort: parsed.daemonPort,
        cdpPort: typeof parsed.cdpPort === "number" ? parsed.cdpPort : null,
        token: parsed.token,
        mode: parsed.mode === "browser" ? "browser" : "cdp",
        startedAt: typeof parsed.startedAt === "string" ? parsed.startedAt : "",
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function writeRuntimeState(
  state: RuntimeState,
  configDir: string = getConfigDir(),
): Promise<void> {
  await fs.mkdir(configDir, { recursive: true, mode: 0o700 });
  const filePath = getRuntimeFilePath(configDir);
  const tmpPath = `${filePath}.tmp-${process.pid}-${Date.now()}`;
  await fs.writeFile(tmpPath, `${JSON.stringify(state, null, 2)}\n`, {
    encoding: "utf8",
    mode: 0o600,
  });
  await fs.rename(tmpPath, filePath);
  if (process.platform !== "win32") {
    await fs.chmod(filePath, 0o600);
  }
}

export async function clearRuntimeState(
  configDir: string = getConfigDir(),
): Promise<void> {
  try {
    await fs.unlink(getRuntimeFilePath(configDir));
  } catch {
    // ignore missing file
  }
}

function isPidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException)?.code;
    return code === "EPERM";
  }
}

export async function isDaemonAlive(state: RuntimeState): Promise<boolean> {
  if (!isPidAlive(state.pid)) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1_500);
    const res = await fetch(`http://127.0.0.1:${state.daemonPort}/api/health`, {
      headers: { Authorization: `Bearer ${state.token}` },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return false;
    const json = (await res.json()) as { ok?: boolean; pid?: number };
    return Boolean(json.ok && json.pid === state.pid);
  } catch {
    return false;
  }
}

export async function readLiveRuntimeState(
  configDir: string = getConfigDir(),
): Promise<RuntimeState | null> {
  const state = await readRuntimeState(configDir);
  if (!state) return null;
  if (await isDaemonAlive(state)) {
    return state;
  }
  await clearRuntimeState(configDir);
  return null;
}

export interface EnsureDaemonOptions {
  cliEntryPath: string;
  configDir?: string;
  cdpPort?: number | null;
  mode: "cdp" | "browser";
  injectMode?: "auto" | "iframe" | "shadow" | "browser";
  keepAlive?: boolean;
  codexHome?: string;
  readyTimeoutMs?: number;
}

export async function ensureDaemonRunning(
  opts: EnsureDaemonOptions,
): Promise<RuntimeState> {
  const configDir = opts.configDir ?? getConfigDir();
  const existing = await readLiveRuntimeState(configDir);
  if (existing) {
    const sameMode = existing.mode === opts.mode;
    const sameCdpPort =
      opts.mode === "browser" ||
      opts.cdpPort == null ||
      existing.cdpPort === opts.cdpPort;
    if (sameMode && sameCdpPort) {
      return existing;
    }
    // Stop mismatched live daemon cleanly so we never leave an orphaned process behind.
    await stopDaemon(configDir);
  }

  await fs.mkdir(configDir, { recursive: true, mode: 0o700 });
  const logPath = getDaemonLogPath(configDir);
  const logFd = fsSync.openSync(logPath, "a", 0o600);

  const args = [opts.cliEntryPath, "--daemon-internal", "--mode", opts.mode];
  if (opts.cdpPort != null) {
    args.push("--cdp-port", String(opts.cdpPort));
  }
  if (opts.injectMode) {
    args.push("--inject-mode", opts.injectMode);
  }
  if (opts.keepAlive) {
    args.push("--keep-alive");
  }

  const child = spawn(process.execPath, args, {
    detached: true,
    stdio: ["ignore", logFd, logFd],
    windowsHide: true,
    env: {
      ...process.env,
      CODEX_REPOWIKI_CONFIG_DIR: configDir,
      ...(opts.codexHome ? { CODEX_HOME: opts.codexHome } : {}),
    },
  });
  child.unref();
  fsSync.closeSync(logFd);

  const deadline = Date.now() + (opts.readyTimeoutMs ?? 5_000);
  while (Date.now() < deadline) {
    const state = await readLiveRuntimeState(configDir);
    if (state) return state;
    await new Promise((r) => setTimeout(r, 150));
  }

  throw new Error(`Timed out waiting for codex-repowiki daemon to start. Check logs at ${logPath}`);
}

export async function stopDaemon(
  configDir: string = getConfigDir(),
): Promise<{ stopped: boolean; pid?: number }> {
  const state = await readRuntimeState(configDir);
  if (!state) {
    return { stopped: false };
  }

  if (!(await isDaemonAlive(state))) {
    await clearRuntimeState(configDir);
    return { stopped: false };
  }

  // Stop ONLY our daemon PID — never Codex.
  try {
    process.kill(state.pid, "SIGTERM");
  } catch {
    await clearRuntimeState(configDir);
    return { stopped: false };
  }

  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    if (!isPidAlive(state.pid)) {
      await clearRuntimeState(configDir);
      return { stopped: true, pid: state.pid };
    }
    await new Promise((r) => setTimeout(r, 100));
  }

  try {
    process.kill(state.pid, "SIGKILL");
  } catch {
    // ignore
  }
  await clearRuntimeState(configDir);
  return { stopped: true, pid: state.pid };
}

export interface AutoExitMonitorOptions {
  hasActiveJobs: () => boolean;
  getLastHeartbeatMs: () => number;
  isCdpAttached: () => boolean;
  wasCdpEverAttached: () => boolean;
  keepAlive: boolean;
  cdpGraceMs?: number;
  heartbeatGraceMs?: number;
  nowFn?: () => number;
  onAutoExit: () => void;
}

export function createAutoExitMonitor(opts: AutoExitMonitorOptions): {
  tick: () => void;
  start: (intervalMs?: number) => void;
  stop: () => void;
} {
  const cdpGraceMs = opts.cdpGraceMs ?? 10_000;
  const heartbeatGraceMs = opts.heartbeatGraceMs ?? 30_000;
  const nowFn = opts.nowFn ?? (() => Date.now());
  let detachedSince: number | null = null;
  let triggered = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const tick = () => {
    if (triggered || opts.keepAlive) return;
    if (!opts.wasCdpEverAttached()) return;

    const now = nowFn();
    if (opts.isCdpAttached()) {
      detachedSince = null;
      return;
    }

    if (detachedSince === null) {
      detachedSince = now;
      return;
    }

    if (now - detachedSince < cdpGraceMs) return;
    if (opts.hasActiveJobs()) return;

    const lastHb = opts.getLastHeartbeatMs();
    if (lastHb > 0 && now - lastHb < heartbeatGraceMs) return;

    triggered = true;
    opts.onAutoExit();
  };

  return {
    tick,
    start(intervalMs = 2_000) {
      if (timer) return;
      timer = setInterval(tick, intervalMs);
      timer.unref?.();
    },
    stop() {
      if (timer) {
        clearInterval(timer);
        timer = null;
      }
    },
  };
}
