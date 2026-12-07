import { describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { LocalSettingsStore } from "../../src/core/settings-store";
import { createHandlers } from "../../src/core/handlers";
import { WikiJobManager } from "../../src/core/rwiki";
import { createRpcDispatcher } from "../../src/daemon/rpc-dispatcher";
import { startDaemonServer } from "../../src/daemon/server";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");

describe("e2e/browser-fallback", () => {
  it("serves built Web UI and shadow IIFE bundle, and executes projects-summary via authenticated HTTP", async () => {
    const webDistDir = path.join(REPO_ROOT, "dist", "web");
    const shadowBundlePath = path.join(REPO_ROOT, "dist", "injector", "shadow-ui.iife.js");

    const shadowStat = await fs.stat(shadowBundlePath);
    expect(shadowStat.size).toBeGreaterThan(1000);

    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-e2e-"));
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-home-"));
    const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-repo-"));
    await fs.mkdir(path.join(repoDir, ".rwiki", "knowledge"), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, ".rwiki", "knowledge", "overview.md"),
      "# Demo Overview\n",
      "utf8",
    );
    await fs.writeFile(
      path.join(codexHome, "config.toml"),
      `[projects."${repoDir}"]\n`,
      "utf8",
    );

    const store = new LocalSettingsStore(path.join(dir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(store, jobs));
    const server = await startDaemonServer({
      settingsStore: store,
      dispatcher,
      codexHome,
      webDistDir,
    });

    try {
      const htmlRes = await fetch(`${server.url}/`);
      expect(htmlRes.status).toBe(200);
      const html = await htmlRes.text();
      expect(html).toContain("<div id=\"root\">");
      expect(html).toContain("<script");

      const projRes = await fetch(`${server.url}/api/projects`, {
        headers: { Authorization: `Bearer ${server.token}` },
      });
      expect(projRes.status).toBe(200);
      const projJson = (await projRes.json()) as { projects: Array<{ rootPath: string }> };
      expect(projJson.projects.some((p) => p.rootPath === repoDir)).toBe(true);

      const sumRes = await fetch(`${server.url}/api/rpc/repowiki.projects-summary`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${server.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ roots: [repoDir] }),
      });
      expect(sumRes.status).toBe(200);
      const sumJson = (await sumRes.json()) as { summaries: Record<string, { exists: boolean }> };
      expect(sumJson.summaries[repoDir]?.exists).toBe(true);
    } finally {
      await server.close();
      await jobs.shutdownAll();
    }
  });
});
