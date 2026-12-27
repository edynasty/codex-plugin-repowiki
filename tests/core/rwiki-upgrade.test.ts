import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  compareRwikiSemver,
  isRwikiUpdateAvailable,
  parseRwikiSemver,
  resolveReleaseInstallTarget,
} from "../../src/core/rwiki";
import { buildTheme } from "../../src/shim/theme";

const cleanupDirs: string[] = [];

afterEach(async () => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

describe("rwiki semver & upgrade detection", () => {
  it("parses standard, prefixed, build-metadata, and prerelease version strings", () => {
    expect(parseRwikiSemver("rwiki 0.4.2")).toMatchObject({
      major: 0,
      minor: 4,
      patch: 2,
      prerelease: [],
      normalized: "0.4.2",
    });
    expect(parseRwikiSemver("rwiki 0.4.1+ompcache")).toMatchObject({
      major: 0,
      minor: 4,
      patch: 1,
      prerelease: [],
      normalized: "0.4.1",
    });
    expect(parseRwikiSemver("v1.2.3-rc.1")).toMatchObject({
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ["rc", "1"],
      normalized: "1.2.3-rc.1",
    });
    expect(parseRwikiSemver("rwiki dev")).toBeNull();
    expect(parseRwikiSemver("")).toBeNull();
  });

  it("compares semver versions and detects upgrades accurately", () => {
    expect(isRwikiUpdateAvailable("rwiki 0.4.1", "v0.4.2")).toBe(true);
    expect(isRwikiUpdateAvailable("rwiki 0.4.1+ompcache", "v0.4.2")).toBe(true);
    expect(isRwikiUpdateAvailable("rwiki 0.4.2-rc.1", "v0.4.2")).toBe(true);
    expect(isRwikiUpdateAvailable("rwiki 0.4.2", "v0.4.2")).toBe(false);
    expect(isRwikiUpdateAvailable("rwiki 0.4.3", "v0.4.2")).toBe(false);
    expect(isRwikiUpdateAvailable("rwiki dev", "v0.4.2")).toBe(false);

    const rc1 = parseRwikiSemver("0.4.2-rc.1")!;
    const rc2 = parseRwikiSemver("0.4.2-rc.2")!;
    const rel = parseRwikiSemver("0.4.2")!;
    expect(compareRwikiSemver(rc1, rc2)).toBe(-1);
    expect(compareRwikiSemver(rc2, rel)).toBe(-1);
    expect(compareRwikiSemver(rel, rel)).toBe(0);
  });

  it("upgrades existing writable user-owned binary in place and rejects symlinks / non-home targets", async () => {
    const binName = process.platform === "win32" ? "rwiki.exe" : "rwiki";

    // Fresh install falls back to default install directory
    const fresh = await resolveReleaseInstallTarget(binName);
    expect(path.basename(fresh.finalPath)).toBe(binName);

    // Existing writable file inside user's home dir -> upgrades in place
    const homeTmp = await fs.mkdtemp(path.join(os.homedir(), ".rwiki-upgrade-test-"));
    cleanupDirs.push(homeTmp);
    const existingBin = path.join(homeTmp, binName);
    await fs.writeFile(existingBin, "#!/bin/sh\necho old\n", { mode: 0o755 });

    const inPlace = await resolveReleaseInstallTarget(binName, existingBin);
    expect(inPlace.finalPath).toBe(existingBin);
    expect(inPlace.installDir).toBe(homeTmp);

    // Symlink inside home dir -> rejected, falls back to default install dir
    const symlinkBin = path.join(homeTmp, "symdir");
    await fs.mkdir(symlinkBin);
    const linkTarget = path.join(symlinkBin, binName);
    await fs.symlink(existingBin, linkTarget);
    const symRes = await resolveReleaseInstallTarget(binName, linkTarget);
    expect(symRes.finalPath).not.toBe(linkTarget);

    // File outside home dir (e.g. /tmp) -> falls back to default user install dir
    const outsideTmp = await fs.mkdtemp(path.join(os.tmpdir(), "rwiki-outside-"));
    cleanupDirs.push(outsideTmp);
    const outsideBin = path.join(outsideTmp, binName);
    await fs.writeFile(outsideBin, "bin");
    const outsideRes = await resolveReleaseInstallTarget(binName, outsideBin);
    expect(outsideRes.finalPath).not.toBe(outsideBin);
  });
});

describe("buildTheme Codex MCP Extensions CSS variable mapping", () => {
  it("maps @openai/mcp-extensions host CSS variables in both light and dark modes", () => {
    const dark = buildTheme("dark", {
      "--color-background-primary": "#181818",
      "--color-background-secondary": "#242424",
      "--color-text-primary": "#ffffff",
      "--color-text-secondary": "#a1a1aa",
      "--color-border-secondary": "#333333",
      "--color-text-info": "#60a5fa",
    });
    expect(dark.mode).toBe("dark");
    expect(dark.colors.surface0).toBe("#181818");
    expect(dark.colors.surface1).toBe("#242424");
    expect(dark.colors.foreground).toBe("#ffffff");
    expect(dark.colors.foregroundMuted).toBe("#a1a1aa");
    expect(dark.colors.border).toBe("#333333");
    expect(dark.colors.accent).toBe("#60a5fa");

    const light = buildTheme("light", {
      "--color-background-primary": "#fafafa",
      "--color-text-primary": "#111111",
    });
    expect(light.mode).toBe("light");
    expect(light.colors.surface0).toBe("#fafafa");
    expect(light.colors.foreground).toBe("#111111");
  });
});
