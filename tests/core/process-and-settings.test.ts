import { describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { execCommand, spawnProcess, terminateProcess } from "../../src/core/process";
import { LocalSettingsStore, getConfigDir } from "../../src/core/settings-store";
import { repowikiSettingsSchema } from "../../src/shared/settings";

describe("shared/settings defaults", () => {
  it("defaults executorMode to codex and agentCitationEnabled to false", () => {
    const parsed = repowikiSettingsSchema.parse({});
    expect(parsed.executorMode).toBe("codex");
    expect(parsed.profileName).toBe("codex-default");
    expect(parsed.agentCitationEnabled).toBe(false);
  });
});

describe("core/process", () => {
  it("execCommand captures stdout and exit code", async () => {
    const res = await execCommand(process.execPath, ["-e", "console.log('ok')"]);
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe("ok");
  });

  it("terminateProcess stops a spawned child process", async () => {
    const child = spawnProcess(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
    await terminateProcess(child, 500);
    expect(child.exitCode !== null || child.signalCode !== null).toBe(true);
  });
});

describe("core/settings-store", () => {
  it("persists settings with 0600 permissions, preserves apiKey locally, and recovers corrupt JSON", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-settings-"));
    const file = path.join(dir, "settings.json");
    const store = new LocalSettingsStore(file);
    const initial = await store.read();
    expect(initial.status).toBe("ready");
    expect(initial.values.agentCitationEnabled).toBe(false);

    await store.update({ apiKey: "sk-secret-123", concurrency: 4 });
    if (process.platform !== "win32") {
      const stat = await fs.stat(file);
      expect(stat.mode & 0o777).toBe(0o600);
    }
    const reloaded = new LocalSettingsStore(file);
    expect((await reloaded.read()).values.apiKey).toBe("sk-secret-123");
    expect((await reloaded.read()).values.concurrency).toBe(4);

    await fs.writeFile(file, "{bad json", "utf8");
    const recovered = new LocalSettingsStore(file);
    expect((await recovered.read()).values.executorMode).toBe("codex");
  });

  it("resolves cross-platform config directories", () => {
    expect(getConfigDir("darwin", {}, "/Users/a")).toBe("/Users/a/.config/codex-repowiki");
    expect(getConfigDir("win32", { APPDATA: "C:\\Users\\a\\AppData\\Roaming" }, "C:\\Users\\a"))
      .toBe(path.win32.join("C:\\Users\\a\\AppData\\Roaming", "codex-repowiki"));
  });
});
