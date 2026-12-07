import { afterEach, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { launchOrAttachCodex } from "../../src/codex/process-launcher";
import { installMacLauncher } from "../../src/codex/launcher-installer";
import { collectDoctorReport, parseCliArgs } from "../../src/cli";
import type { LocatedCodexApp } from "../../src/codex/app-locator";

const FAKE_APP: LocatedCodexApp = {
  executablePath: "/Applications/Codex.app/Contents/MacOS/Codex",
  bundlePath: "/Applications/Codex.app",
  kind: "codex",
};

describe("Codex process launcher, macOS app installer & CLI", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-launcher-test-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("State 1 (not running): launches with --remote-debugging-port and degrades to browser-fallback on CDP timeout", async () => {
    const launched: Array<{ exe: string; args: string[] }> = [];

    const okResult = await launchOrAttachCodex({
      app: FAKE_APP,
      cdpPort: 19222,
      cdpTimeoutMs: 200,
      pollIntervalMs: 20,
      isAppRunningFn: async () => false,
      isCdpReachableFn: async () => launched.length > 0,
      spawnAppFn: async (exe, args) => {
        launched.push({ exe, args });
      },
      gracefulQuitFn: async () => {
        throw new Error("should not quit when not running");
      },
    });

    expect(okResult.outcome).toBe("attached");
    expect(okResult.cdpPort).toBe(19222);
    expect(launched).toEqual([
      {
        exe: FAKE_APP.executablePath,
        args: ["--remote-debugging-port=19222"],
      },
    ]);

    // When CDP port never opens, degrades cleanly to browser-fallback
    const launched2: Array<{ exe: string; args: string[] }> = [];
    const fallbackResult = await launchOrAttachCodex({
      app: FAKE_APP,
      cdpPort: 19223,
      cdpTimeoutMs: 80,
      pollIntervalMs: 20,
      isAppRunningFn: async () => false,
      isCdpReachableFn: async () => false,
      spawnAppFn: async (exe, args) => {
        launched2.push({ exe, args });
      },
      gracefulQuitFn: async () => {
        throw new Error("should not quit");
      },
    });

    expect(fallbackResult.outcome).toBe("browser-fallback");
    expect(fallbackResult.reason).toMatch(/CDP|remote-debugging-port/i);
    expect(launched2).toHaveLength(1);
  });

  it("State 2 (running WITH reachable CDP port): attaches immediately without restarting", async () => {
    let quitCalled = false;
    let spawnCalled = false;

    const result = await launchOrAttachCodex({
      app: FAKE_APP,
      cdpPort: 19222,
      isAppRunningFn: async () => true,
      isCdpReachableFn: async () => true,
      spawnAppFn: async () => {
        spawnCalled = true;
      },
      gracefulQuitFn: async () => {
        quitCalled = true;
        return true;
      },
    });

    expect(result.outcome).toBe("attached");
    expect(result.cdpPort).toBe(19222);
    expect(quitCalled).toBe(false);
    expect(spawnCalled).toBe(false);
  });

  it("State 3 (running WITHOUT CDP port): honors browser, restart (graceful quit), and fail policies", async () => {
    // 1. Default / browser policy: non-destructive fallback, never quits Codex
    let quitCalled = false;
    const browserRes = await launchOrAttachCodex({
      app: FAKE_APP,
      cdpPort: 19222,
      onRunning: "browser",
      isAppRunningFn: async () => true,
      isCdpReachableFn: async () => false,
      spawnAppFn: async () => {
        throw new Error("should not spawn");
      },
      gracefulQuitFn: async () => {
        quitCalled = true;
        return true;
      },
    });
    expect(browserRes.outcome).toBe("browser-fallback");
    expect(quitCalled).toBe(false);

    // 2. fail policy: returns failed without touching Codex
    const failRes = await launchOrAttachCodex({
      app: FAKE_APP,
      cdpPort: 19222,
      onRunning: "fail",
      isAppRunningFn: async () => true,
      isCdpReachableFn: async () => false,
      spawnAppFn: async () => {
        throw new Error("should not spawn");
      },
      gracefulQuitFn: async () => {
        quitCalled = true;
        return true;
      },
    });
    expect(failRes.outcome).toBe("failed");
    expect(quitCalled).toBe(false);

    // 3. restart policy: graceful quit -> waits for exit -> relaunches with CDP
    let running = true;
    let cdpReady = false;
    const quitEvents: string[] = [];
    const relaunched: string[][] = [];

    const restartRes = await launchOrAttachCodex({
      app: FAKE_APP,
      cdpPort: 19222,
      onRunning: "restart",
      cdpTimeoutMs: 200,
      pollIntervalMs: 20,
      isAppRunningFn: async () => running,
      isCdpReachableFn: async () => cdpReady,
      gracefulQuitFn: async (app) => {
        quitEvents.push(app.bundlePath);
        running = false;
        return true;
      },
      spawnAppFn: async (_exe, args) => {
        relaunched.push(args);
        running = true;
        cdpReady = true;
      },
    });
    expect(restartRes.outcome).toBe("attached");
    expect(quitEvents).toEqual([FAKE_APP.bundlePath]);
    expect(relaunched).toEqual([["--remote-debugging-port=19222"]]);
  });

  it("installMacLauncher creates Codex with RepoWiki.app with 0755 executable launcher", async () => {
    const appsDir = path.join(tmpDir, "Applications");
    const result = await installMacLauncher({
      applicationsDir: appsDir,
      cliPath: "/usr/local/bin/codex-repowiki",
    });

    const plistPath = path.join(result.appBundlePath, "Contents", "Info.plist");
    const launcherPath = path.join(result.appBundlePath, "Contents", "MacOS", "launcher");

    const plist = await fs.readFile(plistPath, "utf8");
    const launcher = await fs.readFile(launcherPath, "utf8");
    const stat = await fs.stat(launcherPath);

    expect(result.appBundlePath).toBe(path.join(appsDir, "Codex with RepoWiki.app"));
    expect(plist).toContain("com.repowiki.codex-launcher");
    expect(plist).toContain("<string>launcher</string>");
    expect(launcher).toContain('mkdir -p "$HOME/.config/codex-repowiki"');
    expect(launcher).toContain("start --on-running=browser");
    expect(launcher).toContain("/usr/local/bin/codex-repowiki");
    expect(stat.mode & 0o777).toBe(0o755);
  });

  it("collectDoctorReport handles missing Codex/rwiki gracefully and parseCliArgs parses flags", async () => {
    const emptyCodexHome = path.join(tmpDir, "empty-codex");
    const emptyConfigDir = path.join(tmpDir, "empty-config");
    await fs.mkdir(emptyCodexHome, { recursive: true });
    await fs.mkdir(emptyConfigDir, { recursive: true });

    const report = await collectDoctorReport({
      codexHome: emptyCodexHome,
      configDir: emptyConfigDir,
      locateAppFn: async () => null,
      detectRwikiFn: async () => ({ available: false, path: "", version: "" }),
    });

    expect(report.nodeVersion).toMatch(/^v\d+/);
    expect(report.codexApp).toBeNull();
    expect(report.rwiki.available).toBe(false);
    expect(report.projectCount).toBe(0);
    expect(report.daemon.running).toBe(false);

    const parsed = parseCliArgs([
      "start",
      "--app-path=/Applications/ChatGPT.app",
      "--cdp-port",
      "19333",
      "--inject-mode=shadow",
      "--on-running=restart",
      "--foreground",
      "--keep-alive",
    ]);
    expect(parsed.command).toBe("start");
    expect(parsed.appPath).toBe("/Applications/ChatGPT.app");
    expect(parsed.cdpPort).toBe(19333);
    expect(parsed.injectMode).toBe("shadow");
    expect(parsed.onRunning).toBe("restart");
    expect(parsed.foreground).toBe(true);
    expect(parsed.keepAlive).toBe(true);
  });
});
