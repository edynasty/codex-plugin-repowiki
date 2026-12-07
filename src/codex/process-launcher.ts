import { spawn } from "node:child_process";
import * as path from "node:path";
import * as readline from "node:readline/promises";
import { execCommand } from "../core/process";
import type { LocatedCodexApp } from "./app-locator";

export type OnRunningPolicy = "browser" | "restart" | "fail";

export interface LaunchOrAttachOptions {
  app: LocatedCodexApp;
  cdpPort: number;
  onRunning?: OnRunningPolicy;
  cdpTimeoutMs?: number;
  quitTimeoutMs?: number;
  pollIntervalMs?: number;
  interactive?: boolean;
  isAppRunningFn?: (app: LocatedCodexApp) => Promise<boolean>;
  isCdpReachableFn?: (cdpPort: number) => Promise<boolean>;
  spawnAppFn?: (executablePath: string, args: string[]) => Promise<void>;
  gracefulQuitFn?: (app: LocatedCodexApp) => Promise<boolean>;
  promptUserFn?: () => Promise<OnRunningPolicy | "cancel">;
}

export interface LaunchOrAttachResult {
  outcome: "attached" | "browser-fallback" | "cancelled" | "failed";
  cdpPort?: number;
  reason?: string;
}

export async function isCdpPortReachable(cdpPort: number): Promise<boolean> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 1_200);
  try {
    const res = await fetch(`http://127.0.0.1:${cdpPort}/json/version`, {
      signal: controller.signal,
    });
    return res.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

export async function isCodexAppRunning(app: LocatedCodexApp): Promise<boolean> {
  if (process.platform === "win32") {
    const imageName = path.basename(app.executablePath);
    try {
      const res = await execCommand(
        "tasklist",
        ["/FI", `IMAGENAME eq ${imageName}`, "/NH"],
        { timeout: 3_000 },
      );
      return res.stdout.toLowerCase().includes(imageName.toLowerCase());
    } catch {
      return false;
    }
  }

  try {
    const res = await execCommand("pgrep", ["-f", app.executablePath], {
      timeout: 3_000,
    });
    if (res.exitCode !== 0) return false;
    const pids = res.stdout
      .split(/\r?\n/)
      .map((line) => Number.parseInt(line.trim(), 10))
      .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid && pid !== process.ppid);
    return pids.length > 0;
  } catch {
    return false;
  }
}

/**
 * Gracefully requests the OS to quit Codex.
 * NEVER uses SIGKILL or Windows `taskkill /F`.
 */
export async function gracefulQuitCodexApp(app: LocatedCodexApp): Promise<boolean> {
  if (process.platform === "darwin") {
    const appName = path.basename(app.bundlePath, ".app");
    try {
      const res = await execCommand(
        "osascript",
        ["-e", `tell application "${appName.replace(/"/g, '\\"')}" to quit`],
        { timeout: 5_000 },
      );
      return res.exitCode === 0;
    } catch {
      return false;
    }
  }

  if (process.platform === "win32") {
    const imageName = path.basename(app.executablePath);
    try {
      const res = await execCommand("taskkill", ["/IM", imageName], {
        timeout: 5_000,
      });
      return res.exitCode === 0;
    } catch {
      return false;
    }
  }

  try {
    const res = await execCommand("pkill", ["-TERM", "-f", app.executablePath], {
      timeout: 5_000,
    });
    return res.exitCode === 0;
  } catch {
    return false;
  }
}

export async function spawnCodexApp(
  executablePath: string,
  args: string[],
): Promise<void> {
  const child = spawn(executablePath, args, {
    detached: true,
    stdio: "ignore",
    windowsHide: false,
  });
  child.unref();
}

async function defaultInteractivePrompt(): Promise<OnRunningPolicy | "cancel"> {
  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  try {
    console.log(
      "\nCodex is already running without a remote debugging port (--remote-debugging-port).",
    );
    console.log("Choose how to proceed:");
    console.log("  [1] Open Browser Fallback now (default, keeps Codex untouched)");
    console.log("  [2] Gracefully restart Codex with CDP enabled");
    console.log("  [3] Cancel");
    const answer = (await rl.question("Select [1/2/3] (default 1): ")).trim();
    if (answer === "2") return "restart";
    if (answer === "3") return "cancel";
    return "browser";
  } finally {
    rl.close();
  }
}

async function waitForCondition(
  predicate: () => Promise<boolean>,
  timeoutMs: number,
  pollIntervalMs: number,
): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((r) => setTimeout(r, pollIntervalMs));
  }
  return false;
}

export async function launchOrAttachCodex(
  opts: LaunchOrAttachOptions,
): Promise<LaunchOrAttachResult> {
  const isAppRunning = opts.isAppRunningFn ?? isCodexAppRunning;
  const isCdpReachable = opts.isCdpReachableFn ?? isCdpPortReachable;
  const spawnApp = opts.spawnAppFn ?? spawnCodexApp;
  const gracefulQuit = opts.gracefulQuitFn ?? gracefulQuitCodexApp;
  const cdpTimeoutMs = opts.cdpTimeoutMs ?? 15_000;
  const quitTimeoutMs = opts.quitTimeoutMs ?? 10_000;
  const pollIntervalMs = opts.pollIntervalMs ?? 250;

  // State 2: CDP is already reachable -> attach directly without touching the process
  if (await isCdpReachable(opts.cdpPort)) {
    return { outcome: "attached", cdpPort: opts.cdpPort };
  }

  const running = await isAppRunning(opts.app);

  // State 3: Running without CDP
  if (running) {
    let policy: OnRunningPolicy | "cancel";
    if (opts.onRunning) {
      policy = opts.onRunning;
    } else if (opts.interactive ?? Boolean(process.stdin.isTTY && process.stdout.isTTY)) {
      policy = await (opts.promptUserFn ?? defaultInteractivePrompt)();
    } else {
      policy = "browser";
    }

    if (policy === "cancel") {
      return { outcome: "cancelled", reason: "Cancelled by user" };
    }
    if (policy === "fail") {
      return {
        outcome: "failed",
        reason:
          "Codex is already running without CDP enabled (--on-running=fail)",
      };
    }
    if (policy === "browser") {
      return {
        outcome: "browser-fallback",
        reason:
          "Codex is already running without CDP; opening non-destructive Browser Fallback",
      };
    }

    // policy === "restart": graceful quit first, NEVER force-kill
    await gracefulQuit(opts.app);
    const exited = await waitForCondition(
      async () => !(await isAppRunning(opts.app)),
      quitTimeoutMs,
      pollIntervalMs,
    );
    if (!exited) {
      return {
        outcome: "browser-fallback",
        reason:
          "Codex did not exit after graceful quit request; falling back to Browser mode without force-killing Codex",
      };
    }
  }

  // State 1 (or after clean restart): launch with --remote-debugging-port
  await spawnApp(opts.app.executablePath, [
    `--remote-debugging-port=${opts.cdpPort}`,
  ]);

  const reachable = await waitForCondition(
    () => isCdpReachable(opts.cdpPort),
    cdpTimeoutMs,
    pollIntervalMs,
  );
  if (reachable) {
    return { outcome: "attached", cdpPort: opts.cdpPort };
  }

  return {
    outcome: "browser-fallback",
    reason: `Codex launched, but CDP port ${opts.cdpPort} did not become reachable within ${cdpTimeoutMs}ms (remote-debugging-port may be disabled in this build); opening Browser Fallback`,
  };
}
