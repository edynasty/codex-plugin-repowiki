import { readFile } from "node:fs/promises";
import * as path from "node:path";
import { McpServer, type Icon } from "@modelcontextprotocol/server";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { HookAutoSyncWatcher } from "../core/auto-sync-watcher";
import { attachPostJobAutoPublishHooks, createHandlers } from "../core/handlers";
import { WikiJobManager } from "../core/rwiki";
import { getConfigDir, LocalSettingsStore } from "../core/settings-store";
import { createRpcDispatcher } from "../daemon/rpc-dispatcher";
import { registerRepoWikiServer } from "./register";

const FALLBACK_ICON_LIGHT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#111827" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg>';

const FALLBACK_ICON_DARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#F3F4F6" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M12 7v14"/><path d="M3 18a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h5a4 4 0 0 1 4 4 4 4 0 0 1 4-4h5a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-6a3 3 0 0 0-3 3 3 3 0 0 0-3-3z"/></svg>';

async function loadIcons(): Promise<Icon[]> {
  return Promise.all(
    (["light", "dark"] as const).map(async (theme) => {
      const rel = theme === "dark" ? "../assets/icon-dark.svg" : "../assets/icon.svg";
      const fallback = theme === "dark" ? FALLBACK_ICON_DARK : FALLBACK_ICON_LIGHT;
      let svg = fallback;
      try {
        svg = await readFile(new URL(rel, import.meta.url), "utf8");
      } catch {
        svg = fallback;
      }
      return {
        src: `data:image/svg+xml,${encodeURIComponent(svg)}`,
        mimeType: "image/svg+xml",
        sizes: ["any"],
        theme,
      };
    }),
  );
}

async function main() {
  const [icons, html] = await Promise.all([
    loadIcons(),
    readFile(new URL("./app.html", import.meta.url), "utf8"),
  ]);

  const configDir = getConfigDir();
  const settingsStore = new LocalSettingsStore(path.join(configDir, "settings.json"));
  const jobs = new WikiJobManager();
  attachPostJobAutoPublishHooks(jobs, settingsStore);
  const autoSyncWatcher = new HookAutoSyncWatcher();
  autoSyncWatcher.start();
  const handlers = createHandlers(settingsStore, jobs, { autoSyncWatcher });
  const dispatcher = createRpcDispatcher(handlers);

  let shuttingDown = false;
  const cleanupAndExit = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    void Promise.allSettled([autoSyncWatcher.stop(), jobs.shutdownAll()])
      .catch(() => undefined)
      .finally(() => {
        process.exit(0);
      });
  };
  process.on("SIGINT", cleanupAndExit);
  process.on("SIGTERM", cleanupAndExit);

  await serveStdio(async () => {
    const server = new McpServer({
      name: "repowiki",
      title: "RepoWiki",
      version: "0.4.1",
      icons,
    });

    registerRepoWikiServer({
      server,
      settingsStore,
      dispatcher,
      html,
      icons,
    });

    return server;
  });
}

main().catch((err) => {
  process.stderr.write(
    `[repowiki-mcp] fatal: ${err instanceof Error ? err.stack || err.message : String(err)}\n`,
  );
  process.exit(1);
});
