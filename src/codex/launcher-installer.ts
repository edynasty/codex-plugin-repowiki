import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

export interface InstallMacLauncherOptions {
  applicationsDir?: string;
  cliPath?: string;
}

export interface InstallMacLauncherResult {
  appBundlePath: string;
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export async function installMacLauncher(
  opts: InstallMacLauncherOptions = {},
): Promise<InstallMacLauncherResult> {
  const applicationsDir =
    opts.applicationsDir ?? path.join(os.homedir(), "Applications");
  const appBundlePath = path.join(applicationsDir, "Codex with RepoWiki.app");
  const contentsDir = path.join(appBundlePath, "Contents");
  const macosDir = path.join(contentsDir, "MacOS");

  await fs.mkdir(macosDir, { recursive: true });

  const infoPlist = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleDevelopmentRegion</key>
  <string>en</string>
  <key>CFBundleExecutable</key>
  <string>launcher</string>
  <key>CFBundleIdentifier</key>
  <string>com.repowiki.codex-launcher</string>
  <key>CFBundleInfoDictionaryVersion</key>
  <string>6.0</string>
  <key>CFBundleName</key>
  <string>Codex with RepoWiki</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
  <key>CFBundleShortVersionString</key>
  <string>0.1.0</string>
  <key>CFBundleVersion</key>
  <string>1</string>
  <key>LSUIElement</key>
  <true/>
</dict>
</plist>
`;

  const nodeBinDir = path.dirname(process.execPath);
  const resolvedCli = opts.cliPath?.trim();
  const launchCmd = resolvedCli
    ? `${shellQuote(resolvedCli)} start --on-running=browser`
    : `codex-repowiki start --on-running=browser`;

  const launcherScript = `#!/bin/bash
set -euo pipefail
export PATH=${shellQuote(nodeBinDir)}:"$HOME/.local/share/mise/shims:$HOME/.nvm/current/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:$PATH"
mkdir -p "$HOME/.config/codex-repowiki"
exec ${launchCmd} >> "$HOME/.config/codex-repowiki/launcher.log" 2>&1
`;

  const plistPath = path.join(contentsDir, "Info.plist");
  const launcherPath = path.join(macosDir, "launcher");

  await fs.writeFile(plistPath, infoPlist, "utf8");
  await fs.writeFile(launcherPath, launcherScript, { encoding: "utf8", mode: 0o755 });
  if (process.platform !== "win32") {
    await fs.chmod(launcherPath, 0o755);
  }

  return { appBundlePath };
}
