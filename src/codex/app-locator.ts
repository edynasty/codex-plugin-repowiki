import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { execCommand } from "../core/process";

export interface LocatedCodexApp {
  executablePath: string;
  bundlePath: string;
  kind: "codex" | "chatgpt" | "custom";
}

export interface LocateCodexAppOptions {
  appPath?: string;
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
  existsFn?: (targetPath: string) => Promise<boolean>;
  readPlistId?: (appBundlePath: string) => Promise<string | null>;
}

async function defaultExists(targetPath: string): Promise<boolean> {
  try {
    await fs.access(targetPath);
    return true;
  } catch {
    return false;
  }
}

async function defaultReadMacBundleId(appBundlePath: string): Promise<string | null> {
  const plistPath = path.join(appBundlePath, "Contents", "Info.plist");
  try {
    const { stdout } = await execCommand(
      "plutil",
      ["-extract", "CFBundleIdentifier", "raw", "-o", "-", plistPath],
      { timeout: 3_000 },
    );
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

async function resolveMacAppExecutable(
  appBundlePath: string,
  existsFn: (p: string) => Promise<boolean>,
): Promise<string | null> {
  const baseName = path.basename(appBundlePath, ".app");
  const candidates = [
    path.join(appBundlePath, "Contents", "MacOS", baseName),
    path.join(appBundlePath, "Contents", "MacOS", "Codex"),
    path.join(appBundlePath, "Contents", "MacOS", "ChatGPT"),
  ];
  for (const candidate of candidates) {
    if (await existsFn(candidate)) return candidate;
  }
  return null;
}

export async function locateCodexApp(
  opts: LocateCodexAppOptions = {},
): Promise<LocatedCodexApp | null> {
  const platform = opts.platform ?? process.platform;
  const env = opts.env ?? process.env;
  const homeDir = opts.homeDir ?? os.homedir();
  const existsFn = opts.existsFn ?? defaultExists;
  const readPlistId = opts.readPlistId ?? defaultReadMacBundleId;

  const override = opts.appPath?.trim() || env.CODEX_APP_PATH?.trim();
  if (override) {
    if (platform === "darwin" && override.endsWith(".app")) {
      const execPath = await resolveMacAppExecutable(override, existsFn);
      if (execPath) {
        return { executablePath: execPath, bundlePath: override, kind: "custom" };
      }
    } else if (await existsFn(override)) {
      return { executablePath: override, bundlePath: override, kind: "custom" };
    }
    return null;
  }

  if (platform === "darwin") {
    const codexBundles = [
      "/Applications/Codex.app",
      path.join(homeDir, "Applications", "Codex.app"),
    ];
    for (const bundle of codexBundles) {
      const execPath = await resolveMacAppExecutable(bundle, existsFn);
      if (execPath) {
        return { executablePath: execPath, bundlePath: bundle, kind: "codex" };
      }
    }

    const chatgptBundles = [
      "/Applications/ChatGPT.app",
      path.join(homeDir, "Applications", "ChatGPT.app"),
    ];
    for (const bundle of chatgptBundles) {
      const execPath = await resolveMacAppExecutable(bundle, existsFn);
      if (!execPath) continue;
      const bundleId = await readPlistId(bundle);
      if (bundleId === "com.openai.codex") {
        return { executablePath: execPath, bundlePath: bundle, kind: "chatgpt" };
      }
    }
    return null;
  }

  if (platform === "win32") {
    const localAppData =
      env.LOCALAPPDATA?.trim() || path.win32.join(homeDir, "AppData", "Local");
    const candidates: Array<{ exe: string; kind: "codex" | "chatgpt" }> = [
      { exe: path.win32.join(localAppData, "Programs", "Codex", "Codex.exe"), kind: "codex" },
      { exe: path.win32.join(localAppData, "Codex", "Codex.exe"), kind: "codex" },
      { exe: path.win32.join(localAppData, "Programs", "ChatGPT", "ChatGPT.exe"), kind: "chatgpt" },
      { exe: path.win32.join(localAppData, "ChatGPT", "ChatGPT.exe"), kind: "chatgpt" },
    ];
    for (const item of candidates) {
      if (await existsFn(item.exe)) {
        return { executablePath: item.exe, bundlePath: item.exe, kind: item.kind };
      }
    }
    return null;
  }

  return null;
}
