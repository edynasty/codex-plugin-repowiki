import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  getConfigDir,
  LocalSettingsStore,
} from "./core/settings-store";
import { HookAutoSyncWatcher } from "./core/auto-sync-watcher";
import { attachPostJobAutoPublishHooks, createHandlers } from "./core/handlers";
import {
  resolveRwikiBinary,
  syncSettingsToRwikiConfig,
  WikiJobManager,
} from "./core/rwiki";
import { createRpcDispatcher } from "./daemon/rpc-dispatcher";
import { listMergedProjects, startDaemonServer } from "./daemon/server";
import {
  clearRuntimeState,
  createAutoExitMonitor,
  ensureDaemonRunning,
  getDaemonLogPath,
  readLiveRuntimeState,
  stopDaemon,
  writeRuntimeState,
  type RuntimeState,
} from "./daemon/runtime";
import { locateCodexApp, type LocatedCodexApp } from "./codex/app-locator";
import { discoverCodexProjects } from "./codex/project-discovery";
import { syncAgentCitationBlock } from "./codex/agent-citation";
import {
  launchOrAttachCodex,
  type OnRunningPolicy,
} from "./codex/process-launcher";
import { installMacLauncher } from "./codex/launcher-installer";
import {
  CdpController,
  type InjectModePreference,
} from "./cdp/controller";

export type CliCommand =
  | "install-plugin"
  | "start"
  | "attach"
  | "browser"
  | "status"
  | "stop"
  | "doctor"
  | "install-launcher"
  | "help";

export interface ParsedCliArgs {
  command: CliCommand;
  appPath?: string;
  pluginSource?: string;
  cdpPort: number;
  injectMode: InjectModePreference;
  onRunning?: OnRunningPolicy;
  foreground: boolean;
  keepAlive: boolean;
  daemonInternal: boolean;
  internalMode: "cdp" | "browser";
}

const DEFAULT_CDP_PORT = 19222;
const DEFAULT_PLUGIN_REPO = "https://github.com/edynasty/codex-plugin-repowiki";

export function parseCliArgs(argv: string[]): ParsedCliArgs {
  let command: CliCommand = "start";
  let commandSet = false;
  let appPath: string | undefined;
  let pluginSource: string | undefined;
  let cdpPort = DEFAULT_CDP_PORT;
  let injectMode: InjectModePreference = "auto";
  let onRunning: OnRunningPolicy | undefined;
  let foreground = false;
  let keepAlive = false;
  let daemonInternal = false;
  let internalMode: "cdp" | "browser" = "cdp";

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === "--help" || arg === "-h") {
      command = "help";
      commandSet = true;
      continue;
    }
    if (arg === "--foreground") {
      foreground = true;
      continue;
    }
    if (arg === "--keep-alive") {
      keepAlive = true;
      continue;
    }
    if (arg === "--daemon-internal") {
      daemonInternal = true;
      continue;
    }

    const [flag, eqVal] = arg.includes("=") ? arg.split(/=(.*)/s) : [arg, undefined];
    const readValue = () => {
      if (eqVal !== undefined) return eqVal;
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        i++;
        return next;
      }
      return "";
    };

    if (flag === "--app-path") {
      appPath = readValue() || undefined;
      continue;
    }
    if (flag === "--source") {
      pluginSource = readValue() || undefined;
      continue;
    }
    if (flag === "--cdp-port") {
      const parsed = Number.parseInt(readValue(), 10);
      if (Number.isInteger(parsed) && parsed > 0 && parsed <= 65535) {
        cdpPort = parsed;
      }
      continue;
    }
    if (flag === "--inject-mode") {
      const val = readValue();
      if (val === "auto" || val === "iframe" || val === "shadow" || val === "browser") {
        injectMode = val;
      }
      continue;
    }
    if (flag === "--on-running") {
      const val = readValue();
      if (val === "browser" || val === "restart" || val === "fail") {
        onRunning = val;
      }
      continue;
    }
    if (flag === "--mode") {
      const val = readValue();
      if (val === "browser" || val === "cdp") {
        internalMode = val;
      }
      continue;
    }

    if (!arg.startsWith("-") && !commandSet) {
      if (
        arg === "install-plugin" ||
        arg === "start" ||
        arg === "attach" ||
        arg === "browser" ||
        arg === "status" ||
        arg === "stop" ||
        arg === "doctor" ||
        arg === "install-launcher" ||
        arg === "help"
      ) {
        command = arg;
        commandSet = true;
      }
    }
  }

  return {
    command,
    appPath,
    pluginSource,
    cdpPort,
    injectMode,
    onRunning,
    foreground,
    keepAlive,
    daemonInternal,
    internalMode,
  };
}

export interface DoctorReport {
  nodeVersion: string;
  platform: NodeJS.Platform;
  codexApp: LocatedCodexApp | null;
  rwiki: { available: boolean; path: string; version: string };
  projectCount: number;
  daemon: {
    running: boolean;
    pid?: number;
    port?: number;
    cdpPort?: number | null;
    mode?: "cdp" | "browser";
  };
  configDir: string;
  daemonLogPath: string;
}

export interface CollectDoctorOptions {
  appPath?: string;
  codexHome?: string;
  configDir?: string;
  locateAppFn?: typeof locateCodexApp;
  detectRwikiFn?: typeof resolveRwikiBinary;
}

export async function collectDoctorReport(
  opts: CollectDoctorOptions = {},
): Promise<DoctorReport> {
  const configDir = opts.configDir ?? getConfigDir();
  const locateAppFn = opts.locateAppFn ?? locateCodexApp;
  const detectRwikiFn = opts.detectRwikiFn ?? resolveRwikiBinary;

  const [codexApp, rwiki, projects, runtime] = await Promise.all([
    locateAppFn({ appPath: opts.appPath }).catch(() => null),
    detectRwikiFn().catch(() => ({ available: false, path: "", version: "" })),
    discoverCodexProjects({ codexHome: opts.codexHome, filterExisting: false }).catch(
      () => [],
    ),
    readLiveRuntimeState(configDir).catch(() => null),
  ]);

  return {
    nodeVersion: process.version,
    platform: process.platform,
    codexApp,
    rwiki,
    projectCount: projects.length,
    daemon: runtime
      ? {
          running: true,
          pid: runtime.pid,
          port: runtime.daemonPort,
          cdpPort: runtime.cdpPort,
          mode: runtime.mode,
        }
      : { running: false },
    configDir,
    daemonLogPath: getDaemonLogPath(configDir),
  };
}

export function formatDoctorReport(report: DoctorReport): string {
  const lines = [
    "codex-repowiki doctor",
    "---------------------",
    `Node.js:      ${report.nodeVersion} (${report.platform})`,
    `Codex App:    ${
      report.codexApp
        ? `${report.codexApp.bundlePath} (${report.codexApp.kind}) -> ${report.codexApp.executablePath}`
        : "Not detected (use --app-path or Browser Fallback via `codex-repowiki browser`)"
    }`,
    `rwiki CLI:    ${
      report.rwiki.available
        ? `${report.rwiki.path} (${report.rwiki.version || "installed"})`
        : "Not found (can be installed from RepoWiki Settings UI)"
    }`,
    `Projects:     ${report.projectCount} discovered from ~/.codex`,
    `Daemon:       ${
      report.daemon.running
        ? `running (pid=${report.daemon.pid}, port=${report.daemon.port}, mode=${report.daemon.mode}, cdpPort=${report.daemon.cdpPort ?? "none"})`
        : "stopped"
    }`,
    `Config Dir:   ${report.configDir}`,
    `Daemon Log:   ${report.daemonLogPath}`,
  ];
  return lines.join("\n");
}

function getDistPaths(): {
  packageRoot: string;
  cliEntryPath: string;
  webDistDir: string;
  shadowBundlePath: string;
  pluginServerPath: string;
} {
  const currentFile = fileURLToPath(import.meta.url);
  const currentDir = path.dirname(currentFile);
  // When running from dist/cli.js, currentDir === dist/
  // When running from src/cli.ts (e.g. dev/tests), dist/ is ../dist/
  const distDir = path.basename(currentDir) === "dist"
    ? currentDir
    : path.resolve(currentDir, "..", "dist");
  const packageRoot = path.dirname(distDir);
  return {
    packageRoot,
    cliEntryPath: path.join(distDir, "cli.js"),
    webDistDir: path.join(distDir, "web"),
    shadowBundlePath: path.join(distDir, "injector", "shadow-ui.iife.js"),
    pluginServerPath: path.join(packageRoot, "plugin", "dist", "server.js"),
  };
}

export async function resolveDefaultPluginSource(packageRoot: string): Promise<string> {
  const isTransientNpx = /[\\/]_npx[\\/]/.test(packageRoot);
  if (!isTransientNpx) {
    try {
      await Promise.all([
        fs.access(path.join(packageRoot, ".agents", "plugins", "marketplace.json")),
        fs.access(path.join(packageRoot, "plugin", "dist", "server.js")),
      ]);
      return packageRoot;
    } catch {
      // Fall back to GitHub marketplace URL
    }
  }
  return DEFAULT_PLUGIN_REPO;
}

function runCommandCapture(
  cmd: string,
  args: string[],
): Promise<{ code: number; stdout: string; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    let stdout = "";
    let stderr = "";
    child.stdout?.on("data", (chunk: Buffer | string) => {
      stdout += String(chunk);
    });
    child.stderr?.on("data", (chunk: Buffer | string) => {
      stderr += String(chunk);
    });
    child.on("error", (err) => {
      resolve({ code: -1, stdout, stderr: err.message });
    });
    child.on("close", (code) => {
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

async function runInstallPluginCommand(explicitSource?: string): Promise<number> {
  const { packageRoot } = getDistPaths();
  const source = explicitSource?.trim() || (await resolveDefaultPluginSource(packageRoot));

  console.log(`Adding RepoWiki Codex plugin marketplace from: ${source}`);
  const addMkt = await runCommandCapture("codex", ["plugin", "marketplace", "add", source]);
  if (addMkt.code === -1) {
    console.error(
      `Failed to run \`codex\` CLI (${addMkt.stderr}). Ensure Codex CLI is installed and on PATH, or run:`,
    );
    console.error(`  codex plugin marketplace add ${source}`);
    console.error("  codex plugin add repowiki@repowiki");
    return 1;
  }
  const mktCombined = `${addMkt.stdout}\n${addMkt.stderr}`.trim();
  const alreadyConfigured = /already\s+(exists|configured|added)/i.test(mktCombined);
  if (addMkt.code !== 0 && !alreadyConfigured) {
    console.error(mktCombined || `codex plugin marketplace add exited with code ${addMkt.code}`);
    return addMkt.code;
  }
  if (alreadyConfigured) {
    console.log("Marketplace `repowiki` is already configured; continuing with plugin install...");
  } else if (addMkt.stdout.trim()) {
    console.log(addMkt.stdout.trim());
  }

  console.log("Installing native Codex plugin: repowiki@repowiki");
  const addPlugin = await runCommandCapture("codex", ["plugin", "add", "repowiki@repowiki"]);
  const pluginCombined = `${addPlugin.stdout}\n${addPlugin.stderr}`.trim();
  if (addPlugin.code !== 0) {
    console.error(pluginCombined || `codex plugin add exited with code ${addPlugin.code}`);
    return addPlugin.code;
  }
  if (addPlugin.stdout.trim()) {
    console.log(addPlugin.stdout.trim());
  }
  console.log("");
  console.log("RepoWiki native Codex plugin installed (zero CDP required).");
  console.log("Open Codex Desktop (v26.1204+) to find RepoWiki in the sidebar, thread side panel, and composer @mentions.");
  return 0;
}

export function openInDefaultBrowser(url: string): void {
  if (process.platform === "darwin") {
    const child = spawn("open", [url], { detached: true, stdio: "ignore" });
    child.unref();
    return;
  }
  if (process.platform === "win32") {
    const child = spawn("cmd", ["/c", "start", "", url], {
      detached: true,
      stdio: "ignore",
      windowsHide: true,
    });
    child.unref();
    return;
  }
  const child = spawn("xdg-open", [url], { detached: true, stdio: "ignore" });
  child.unref();
}

function buildBrowserUrl(state: RuntimeState): string {
  return `http://127.0.0.1:${state.daemonPort}/?token=${encodeURIComponent(state.token)}`;
}

async function runDaemonProcess(opts: {
  mode: "cdp" | "browser";
  cdpPort: number | null;
  injectMode: InjectModePreference;
  keepAlive: boolean;
}): Promise<void> {
  const configDir = getConfigDir();
  const { webDistDir, shadowBundlePath } = getDistPaths();
  const settingsStore = new LocalSettingsStore(path.join(configDir, "settings.json"));
  const jobs = new WikiJobManager();
  attachPostJobAutoPublishHooks(jobs, settingsStore);
  const autoSyncWatcher = new HookAutoSyncWatcher();
  autoSyncWatcher.start();
  const handlers = createHandlers(settingsStore, jobs, { autoSyncWatcher });
  const dispatcher = createRpcDispatcher(handlers);

  let lastHeartbeatMs = 0;
  let cdpController: CdpController | null = null;
  let shuttingDown = false;

  const server = await startDaemonServer({
    port: 0,
    dispatcher,
    settingsStore,
    webDistDir,
    onHeartbeat: () => {
      lastHeartbeatMs = Date.now();
    },
    getCdpStatus: () => {
      const st = cdpController?.getStatus();
      return {
        attached: st?.attached ?? false,
        mode: st?.mode ?? null,
        targetTitle: st?.targetTitle ?? null,
      };
    },
  });

  const daemonOrigin = `http://127.0.0.1:${server.port}`;
  const runtimeState: RuntimeState = {
    pid: process.pid,
    daemonPort: server.port,
    cdpPort: opts.mode === "cdp" ? opts.cdpPort : null,
    token: server.token,
    mode: opts.mode,
    startedAt: new Date().toISOString(),
  };

  await writeRuntimeState(runtimeState, configDir);

  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    autoExit.stop();
    await autoSyncWatcher.stop().catch(() => undefined);
    await cdpController?.stop().catch(() => undefined);
    await jobs.shutdownAll().catch(() => undefined);
    await server.close().catch(() => undefined);
    await clearRuntimeState(configDir).catch(() => undefined);
    process.exit(0);
  };

  const autoExit = createAutoExitMonitor({
    hasActiveJobs: () => jobs.hasRunningJobs(),
    getLastHeartbeatMs: () => lastHeartbeatMs,
    isCdpAttached: () => cdpController?.getStatus().attached ?? false,
    wasCdpEverAttached: () => cdpController?.getStatus().everAttached ?? false,
    keepAlive: opts.keepAlive || opts.mode === "browser",
    onAutoExit: () => {
      console.log("[codex-repowiki] Codex closed and no active jobs/heartbeats; exiting daemon.");
      void shutdown();
    },
  });

  if (opts.mode === "cdp" && opts.cdpPort != null) {
    let shadowBundleSource = "";
    try {
      shadowBundleSource = await fs.readFile(shadowBundlePath, "utf8");
    } catch {
      shadowBundleSource = "";
    }

    cdpController = new CdpController({
      cdpPort: opts.cdpPort,
      daemonOrigin,
      daemonToken: server.token,
      injectMode: opts.injectMode,
      dispatcher,
      settingsStore,
      listProjects: () => listMergedProjects(),
      shadowBundleSource,
      onAttached: (info) => {
        console.log(
          `[codex-repowiki] Attached to "${info.targetTitle}" via ${info.mode} mode.`,
        );
      },
      onFallbackRequired: (reason) => {
        console.log(`[codex-repowiki] Switching to Browser Fallback: ${reason}`);
        openInDefaultBrowser(buildBrowserUrl(runtimeState));
      },
      onSettingsUpdated: async (prev, next) => {
        if (prev.agentCitationEnabled !== next.agentCitationEnabled) {
          await syncAgentCitationBlock(next.agentCitationEnabled);
        }
        if (next.syncToRwikiConfig && next.executorMode !== "rwiki-config") {
          await syncSettingsToRwikiConfig(next).catch(() => undefined);
        }
      },
    });
    await cdpController.start();
  }

  autoExit.start();

  process.on("SIGINT", () => void shutdown());
  process.on("SIGTERM", () => void shutdown());

  console.log(
    `[codex-repowiki] Daemon listening on ${daemonOrigin} (mode=${opts.mode}, pid=${process.pid})`,
  );
}

function printHelp(): void {
  console.log(`codex-repowiki - RepoWiki integration for Codex Desktop

Usage:
  codex-repowiki install-plugin [--source <path|url>]  Install native Codex Desktop plugin (recommended, zero CDP)
  codex-repowiki browser [options]                     Open RepoWiki in your default browser (zero CDP required)
  codex-repowiki start [options]                       Legacy CDP: launch/attach to Codex Desktop with RepoWiki
  codex-repowiki attach [options]                      Legacy CDP: attach to an already running CDP-enabled Codex
  codex-repowiki status                                Show daemon and CDP attachment status
  codex-repowiki stop                                  Stop ONLY the RepoWiki daemon (never closes Codex)
  codex-repowiki doctor [options]                      Diagnose Node.js, Codex app path, rwiki CLI, and projects
  codex-repowiki install-launcher                      Create ~/Applications/Codex with RepoWiki.app (macOS)

Options:
  --source <path|repo|url>                             Marketplace source for install-plugin (local path or Git URL)
  --app-path <path>                                    Override Codex.app / ChatGPT.app / Codex.exe path
  --cdp-port <port>                                    CDP remote debugging port (default: ${DEFAULT_CDP_PORT})
  --inject-mode <auto|iframe|shadow|browser>           Force injection mode (default: auto)
  --on-running <browser|restart|fail>                  Behavior if Codex is already running without CDP
  --foreground                                         Run daemon in foreground instead of detached background
  --keep-alive                                         Keep daemon running after Codex exits
`);
}

export async function runCli(argv: string[] = process.argv.slice(2)): Promise<number> {
  const parsed = parseCliArgs(argv);

  if (parsed.daemonInternal) {
    await runDaemonProcess({
      mode: parsed.internalMode,
      cdpPort: parsed.internalMode === "cdp" ? parsed.cdpPort : null,
      injectMode: parsed.injectMode,
      keepAlive: parsed.keepAlive,
    });
    return 0;
  }

  if (parsed.command === "help") {
    printHelp();
    return 0;
  }

  if (parsed.command === "doctor") {
    const report = await collectDoctorReport({ appPath: parsed.appPath });
    console.log(formatDoctorReport(report));
    return 0;
  }

  if (parsed.command === "status") {
    const state = await readLiveRuntimeState();
    if (!state) {
      console.log("codex-repowiki daemon is not running.");
      return 0;
    }
    let cdpText = "not attached";
    try {
      const res = await fetch(`http://127.0.0.1:${state.daemonPort}/api/health`, {
        headers: { Authorization: `Bearer ${state.token}` },
      });
      if (res.ok) {
        const health = (await res.json()) as {
          cdp?: { attached?: boolean; mode?: string | null; targetTitle?: string | null };
        };
        if (health.cdp?.attached) {
          cdpText = `attached (${health.cdp.mode ?? "unknown"} -> ${health.cdp.targetTitle ?? "Codex"})`;
        } else if (health.cdp?.mode) {
          cdpText = `mode=${health.cdp.mode}`;
        }
      }
    } catch {
      // ignore
    }
    console.log(
      `Daemon running: pid=${state.pid}, port=${state.daemonPort}, mode=${state.mode}, cdp=${cdpText}`,
    );
    console.log(`Browser URL:    ${buildBrowserUrl(state)}`);
    return 0;
  }

  if (parsed.command === "stop") {
    const res = await stopDaemon();
    if (res.stopped) {
      console.log(`Stopped codex-repowiki daemon (pid=${res.pid}). Codex was left untouched.`);
    } else {
      console.log("codex-repowiki daemon was not running.");
    }
    return 0;
  }

  if (parsed.command === "install-plugin") {
    return runInstallPluginCommand(parsed.pluginSource);
  }

  if (parsed.command === "install-launcher") {
    if (process.platform !== "darwin") {
      console.error("install-launcher is only supported on macOS.");
      return 1;
    }
    const { cliEntryPath } = getDistPaths();
    const { appBundlePath } = await installMacLauncher({ cliPath: cliEntryPath });
    console.log(`Installed macOS launcher at: ${appBundlePath}`);
    return 0;
  }

  const { cliEntryPath } = getDistPaths();

  if (parsed.command === "browser" || parsed.injectMode === "browser") {
    if (parsed.foreground) {
      await runDaemonProcess({
        mode: "browser",
        cdpPort: null,
        injectMode: "browser",
        keepAlive: true,
      });
      return 0;
    }
    const state = await ensureDaemonRunning({
      cliEntryPath,
      mode: "browser",
      injectMode: "browser",
      keepAlive: true,
    });
    const url = buildBrowserUrl(state);
    openInDefaultBrowser(url);
    console.log(`RepoWiki Browser mode opened: ${url}`);
    return 0;
  }

  if (parsed.command === "attach") {
    if (parsed.foreground) {
      await runDaemonProcess({
        mode: "cdp",
        cdpPort: parsed.cdpPort,
        injectMode: parsed.injectMode,
        keepAlive: parsed.keepAlive,
      });
      return 0;
    }
    const state = await ensureDaemonRunning({
      cliEntryPath,
      mode: "cdp",
      cdpPort: parsed.cdpPort,
      injectMode: parsed.injectMode,
      keepAlive: parsed.keepAlive,
    });
    console.log(
      `Attached daemon (pid=${state.pid}, port=${state.daemonPort}) to CDP port ${parsed.cdpPort}.`,
    );
    console.log(`Browser Fallback URL: ${buildBrowserUrl(state)}`);
    return 0;
  }

  // Default command: "start"
  const app = await locateCodexApp({ appPath: parsed.appPath });
  if (!app) {
    console.log(
      "Codex Desktop app not found; starting RepoWiki in Browser Fallback mode.",
    );
    if (parsed.foreground) {
      await runDaemonProcess({
        mode: "browser",
        cdpPort: null,
        injectMode: "browser",
        keepAlive: true,
      });
      return 0;
    }
    const state = await ensureDaemonRunning({
      cliEntryPath,
      mode: "browser",
      injectMode: "browser",
      keepAlive: true,
    });
    const url = buildBrowserUrl(state);
    openInDefaultBrowser(url);
    console.log(`RepoWiki Browser Fallback opened: ${url}`);
    return 0;
  }

  const launchResult = await launchOrAttachCodex({
    app,
    cdpPort: parsed.cdpPort,
    onRunning: parsed.onRunning,
  });

  if (launchResult.outcome === "cancelled") {
    console.log("Cancelled.");
    return 0;
  }
  if (launchResult.outcome === "failed") {
    console.error(launchResult.reason || "Failed to attach to Codex.");
    return 1;
  }

  if (launchResult.outcome === "browser-fallback") {
    if (launchResult.reason) {
      console.log(launchResult.reason);
    }
    if (parsed.foreground) {
      await runDaemonProcess({
        mode: "browser",
        cdpPort: null,
        injectMode: "browser",
        keepAlive: true,
      });
      return 0;
    }
    const state = await ensureDaemonRunning({
      cliEntryPath,
      mode: "browser",
      injectMode: "browser",
      keepAlive: true,
    });
    const url = buildBrowserUrl(state);
    openInDefaultBrowser(url);
    console.log(`RepoWiki Browser Fallback opened: ${url}`);
    return 0;
  }

  // launchResult.outcome === "attached"
  if (parsed.foreground) {
    await runDaemonProcess({
      mode: "cdp",
      cdpPort: parsed.cdpPort,
      injectMode: parsed.injectMode,
      keepAlive: parsed.keepAlive,
    });
    return 0;
  }

  const state = await ensureDaemonRunning({
    cliEntryPath,
    mode: "cdp",
    cdpPort: parsed.cdpPort,
    injectMode: parsed.injectMode,
    keepAlive: parsed.keepAlive,
  });
  console.log(
    `RepoWiki daemon started (pid=${state.pid}, port=${state.daemonPort}) and attached to Codex on CDP port ${parsed.cdpPort}.`,
  );
  console.log(`Shortcut inside Codex: Cmd+Shift+W (macOS) / Ctrl+Shift+W (Win/Linux)`);
  console.log(`Browser Fallback URL:  ${buildBrowserUrl(state)}`);
  return 0;
}

function isDirectCliInvocation(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    const resolvedSelf = path.resolve(fileURLToPath(import.meta.url));
    const resolvedArgv = path.resolve(entry);
    return (
      resolvedSelf === resolvedArgv ||
      path.basename(resolvedArgv) === "codex-repowiki" ||
      path.basename(resolvedArgv) === "cli.js"
    );
  } catch {
    return false;
  }
}

if (isDirectCliInvocation()) {
  runCli().then(
    (code) => {
      if (code !== 0) process.exit(code);
    },
    (err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    },
  );
}
