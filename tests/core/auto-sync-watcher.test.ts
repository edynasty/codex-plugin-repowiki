import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { HookAutoSyncWatcher } from "../../src/core/auto-sync-watcher";
import { createHandlers } from "../../src/core/handlers";
import { WikiJobManager } from "../../src/core/rwiki";
import { LocalSettingsStore } from "../../src/core/settings-store";
import { resolveRwikiStateDir } from "../../src/core/stats";
import {
  getGithubWikiSyncRecord,
  recordGithubPagesPublishResult,
  recordGithubWikiPushResult,
  setGithubPagesAutoPublish,
  setGithubWikiAutoPush,
  setWorkspaceIgnored,
} from "../../src/core/workspace-registry";

async function withIsolatedEnv(
  fn: (ctx: {
    pluginDataDir: string;
    rwikiHome: string;
    repoDir: string;
    configDir: string;
  }) => Promise<void>,
): Promise<void> {
  const prevPluginData = process.env.RWIKI_PLUGIN_DATA_DIR;
  const prevRwikiHome = process.env.RWIKI_HOME;
  const prevConfigDir = process.env.CODEX_REPOWIKI_CONFIG_DIR;
  const base = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-autosync-"));
  const pluginDataDir = path.join(base, "plugin-data");
  const rwikiHome = path.join(base, "rwiki-home");
  const repoDir = path.join(base, "repo");
  const configDir = path.join(base, "config");
  await fs.mkdir(pluginDataDir, { recursive: true });
  await fs.mkdir(rwikiHome, { recursive: true });
  await fs.mkdir(repoDir, { recursive: true });
  await fs.mkdir(configDir, { recursive: true });
  process.env.RWIKI_PLUGIN_DATA_DIR = pluginDataDir;
  process.env.RWIKI_HOME = rwikiHome;
  process.env.CODEX_REPOWIKI_CONFIG_DIR = configDir;
  try {
    await fn({ pluginDataDir, rwikiHome, repoDir, configDir });
  } finally {
    if (prevPluginData === undefined) delete process.env.RWIKI_PLUGIN_DATA_DIR;
    else process.env.RWIKI_PLUGIN_DATA_DIR = prevPluginData;
    if (prevRwikiHome === undefined) delete process.env.RWIKI_HOME;
    else process.env.RWIKI_HOME = prevRwikiHome;
    if (prevConfigDir === undefined) delete process.env.CODEX_REPOWIKI_CONFIG_DIR;
    else process.env.CODEX_REPOWIKI_CONFIG_DIR = prevConfigDir;
    await fs.rm(base, { recursive: true, force: true });
  }
}

async function writeAutoJson(
  repoDir: string,
  payload: Record<string, unknown>,
): Promise<string> {
  const stateDir = await resolveRwikiStateDir(repoDir);
  await fs.mkdir(stateDir, { recursive: true });
  const autoPath = path.join(stateDir, "auto.json");
  await fs.writeFile(autoPath, JSON.stringify(payload, null, 2) + "\n", "utf8");
  return autoPath;
}

describe("HookAutoSyncWatcher (v0.3.3)", () => {
  it("triggers GitHub Wiki auto-push when hook auto-update finishes newer than lastPushAt, and deduplicates", async () => {
    await withIsolatedEnv(async ({ pluginDataDir, repoDir }) => {
      await setGithubWikiAutoPush(repoDir, true);
      const regPath = path.join(pluginDataDir, "workspaces-registry.json");
      const reg = JSON.parse(await fs.readFile(regPath, "utf8"));
      const canonical = await fs.realpath(repoDir);
      reg.githubWikiSync[canonical].lastPushAt = "2026-12-16T12:48:55.000Z";
      await fs.writeFile(regPath, JSON.stringify(reg, null, 2), "utf8");

      await writeAutoJson(repoDir, {
        time: "2026-12-17T13:05:19.000Z",
        durationSeconds: 180,
        ok: true,
        run: "20261217T130519Z-abc123",
        published: 15,
        failed: 0,
      });

      const pushed: string[] = [];
      const watcher = new HookAutoSyncWatcher({
        pushWiki: async (root) => {
          pushed.push(root);
          await recordGithubWikiPushResult(root, {
            ok: true,
            message: "pushed",
            pages: 40,
          });
          return { ok: true, message: "pushed" };
        },
        publishPages: async () => {
          throw new Error("should not publish pages when autoPublishPages is false");
        },
      });

      await watcher.scanOnce();
      expect(pushed).toHaveLength(1);
      const rec = await getGithubWikiSyncRecord(repoDir);
      expect(rec.lastAutoPushRunId).toBe("20261217T130519Z-abc123");

      await watcher.scanOnce();
      expect(pushed).toHaveLength(1);

      await writeAutoJson(repoDir, {
        time: "2026-12-17T13:30:00.000Z",
        durationSeconds: 90,
        ok: true,
        run: "20261217T133000Z-def456",
        published: 2,
        failed: 0,
      });
      await watcher.scanOnce();
      expect(pushed).toHaveLength(2);
      const rec2 = await getGithubWikiSyncRecord(repoDir);
      expect(rec2.lastAutoPushRunId).toBe("20261217T133000Z-def456");
    });
  });

  it("triggers both Wiki push and Pages publish when both toggles are enabled", async () => {
    await withIsolatedEnv(async ({ repoDir }) => {
      await setGithubWikiAutoPush(repoDir, true);
      await setGithubPagesAutoPublish(repoDir, true);

      await writeAutoJson(repoDir, {
        time: "2026-12-17T13:05:19.000Z",
        durationSeconds: 10,
        ok: true,
        run: "20261217T130519Z-both01",
        published: 4,
        failed: 0,
      });

      let wikiCalls = 0;
      let pagesCalls = 0;
      const watcher = new HookAutoSyncWatcher({
        pushWiki: async (root) => {
          wikiCalls++;
          await recordGithubWikiPushResult(root, { ok: true, message: "ok", pages: 4 });
          return { ok: true, message: "ok" };
        },
        publishPages: async (root) => {
          pagesCalls++;
          await recordGithubPagesPublishResult(root, {
            ok: true,
            url: "https://example.github.io/repo/",
            message: "ok",
            pages: 4,
          });
          return { ok: true, message: "ok" };
        },
      });

      await watcher.scanOnce();
      expect(wikiCalls).toBe(1);
      expect(pagesCalls).toBe(1);
      const rec = await getGithubWikiSyncRecord(repoDir);
      expect(rec.lastAutoPushRunId).toBe("20261217T130519Z-both01");
      expect(rec.lastAutoPagesRunId).toBe("20261217T130519Z-both01");
    });
  });

  it("skips failed auto-update runs and zero-published no-op runs", async () => {
    await withIsolatedEnv(async ({ repoDir }) => {
      await setGithubWikiAutoPush(repoDir, true);

      let calls = 0;
      const watcher = new HookAutoSyncWatcher({
        pushWiki: async () => {
          calls++;
          return { ok: true, message: "ok" };
        },
      });

      await writeAutoJson(repoDir, {
        time: "2026-12-17T13:05:19.000Z",
        durationSeconds: 10,
        ok: false,
        run: "20261217T130519Z-fail01",
        published: 3,
        failed: 1,
      });
      await watcher.scanOnce();
      expect(calls).toBe(0);

      await writeAutoJson(repoDir, {
        time: "2026-12-17T13:10:00.000Z",
        durationSeconds: 1,
        ok: true,
        run: "20261217T131000Z-noop01",
        published: 0,
        failed: 0,
      });
      await watcher.scanOnce();
      expect(calls).toBe(0);
    });
  });

  it("does not re-push an older auto.json already covered by lastPushAt, and avoids retry storms on failure", async () => {
    await withIsolatedEnv(async ({ repoDir }) => {
      await setGithubWikiAutoPush(repoDir, true);
      await recordGithubWikiPushResult(repoDir, {
        ok: true,
        message: "manual push",
        pages: 10,
      });

      await writeAutoJson(repoDir, {
        time: "2026-12-16T10:00:00.000Z",
        durationSeconds: 30,
        ok: true,
        run: "20261216T100000Z-old001",
        published: 5,
        failed: 0,
      });

      let calls = 0;
      const watcher = new HookAutoSyncWatcher({
        pushWiki: async () => {
          calls++;
          return { ok: false, message: "network timeout" };
        },
      });

      await watcher.scanOnce();
      expect(calls).toBe(0);
      expect((await getGithubWikiSyncRecord(repoDir)).lastAutoPushRunId).toBe(
        "20261216T100000Z-old001",
      );

      await writeAutoJson(repoDir, {
        time: new Date(Date.now() + 60_000).toISOString(),
        durationSeconds: 5,
        ok: true,
        run: "20261217T140000Z-new001",
        published: 2,
        failed: 0,
      });
      await watcher.scanOnce();
      expect(calls).toBe(1);
      await watcher.scanOnce();
      expect(calls).toBe(1);
    });
  });

  it("handles run-2 finishing while run-1 push is in progress", async () => {
    await withIsolatedEnv(async ({ repoDir }) => {
      await setGithubWikiAutoPush(repoDir, true);

      const nowMs = Date.now();
      await writeAutoJson(repoDir, {
        time: new Date(nowMs - 20_000).toISOString(),
        durationSeconds: 10,
        ok: true,
        run: "run-1",
        published: 2,
        failed: 0,
      });

      const pushedRuns: string[] = [];
      const watcher = new HookAutoSyncWatcher({
        pushWiki: async (root) => {
          pushedRuns.push(`call-${pushedRuns.length + 1}`);
          if (pushedRuns.length === 1) {
            await writeAutoJson(repoDir, {
              time: new Date(Date.now() - 35_000).toISOString(),
              durationSeconds: 5,
              ok: true,
              run: "run-2",
              published: 1,
              failed: 0,
            });
          }
          await recordGithubWikiPushResult(root, { ok: true, message: "ok", pages: 10 });
          return { ok: true, message: "ok" };
        },
      });

      await watcher.scanOnce();
      expect(pushedRuns).toHaveLength(1);
      expect((await getGithubWikiSyncRecord(repoDir)).lastAutoPushRunId).toBe("run-1");

      await watcher.scanOnce();
      expect(pushedRuns).toHaveLength(2);
      expect((await getGithubWikiSyncRecord(repoDir)).lastAutoPushRunId).toBe("run-2");
    });
  });

  it("skips ignored workspaces and symlinked auto.json, and baselines old run when toggled via handlers", async () => {
    await withIsolatedEnv(async ({ repoDir, configDir }) => {
      await setGithubWikiAutoPush(repoDir, true);
      await setWorkspaceIgnored(repoDir, true);
      await writeAutoJson(repoDir, {
        time: new Date().toISOString(),
        durationSeconds: 1,
        ok: true,
        run: "run-ignored",
        published: 3,
        failed: 0,
      });

      let wikiCalls = 0;
      let pagesCalls = 0;
      const watcher = new HookAutoSyncWatcher({
        pushWiki: async () => {
          wikiCalls++;
          return { ok: true, message: "ok" };
        },
        publishPages: async () => {
          pagesCalls++;
          return { ok: true, message: "ok" };
        },
      });

      await watcher.scanOnce();
      expect(wikiCalls).toBe(0);

      // Un-ignore, but replace auto.json with a symlink -> must refuse.
      await setWorkspaceIgnored(repoDir, false);
      const stateDir = await resolveRwikiStateDir(repoDir);
      const autoPath = path.join(stateDir, "auto.json");
      const targetPath = path.join(stateDir, "real-auto.json");
      await fs.rename(autoPath, targetPath);
      await fs.symlink(targetPath, autoPath);
      await watcher.scanOnce();
      expect(wikiCalls).toBe(0);

      // Restore regular file and test handler baseline when freshly toggling on.
      await fs.unlink(autoPath);
      await fs.rename(targetPath, autoPath);
      await setGithubWikiAutoPush(repoDir, false);

      const store = new LocalSettingsStore(path.join(configDir, "settings.json"));
      const jobs = new WikiJobManager();
      const handlers = createHandlers(store, jobs, { autoSyncWatcher: watcher });

      await handlers.githubSyncAutoPush({ rootPath: repoDir, enabled: true });
      await handlers.githubPagesAutoPublish({ rootPath: repoDir, enabled: true });
      await watcher.scanOnce();
      expect(wikiCalls).toBe(0);
      expect(pagesCalls).toBe(0);

      // Subsequent new run after toggle DOES trigger both.
      await writeAutoJson(repoDir, {
        time: new Date(Date.now() + 5_000).toISOString(),
        durationSeconds: 1,
        ok: true,
        run: "run-after-toggle",
        published: 1,
        failed: 0,
      });
      await watcher.scanOnce();
      expect(wikiCalls).toBe(1);
      expect(pagesCalls).toBe(1);
    });
  });
});
