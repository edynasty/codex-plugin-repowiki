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
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="3" y="3" width="58" height="58" rx="15" fill="#F4F6F8" stroke="#E2E8F0" stroke-width="2"/><path d="M13 19.5C13 18.119 14.119 17 15.5 17H26C29.314 17 32 19.686 32 23V46.5C30.4 44.8 28.2 43.8 25.6 43.8H15.5C14.119 43.8 13 42.681 13 41.3V19.5Z" fill="#059669" fill-opacity="0.12"/><path d="M32 23C32 19.686 29.314 17 26 17H15.5C14.119 17 13 18.119 13 19.5V41.3C13 42.681 14.119 43.8 15.5 43.8H25.6C28.2 43.8 30.4 44.8 32 46.5C33.6 44.8 35.8 43.8 38.4 43.8H48.5C49.881 43.8 51 42.681 51 41.3V19.5C51 18.119 49.881 17 48.5 17H38C34.686 17 32 19.686 32 23Z" stroke="#18181B" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 23V46.5" stroke="#18181B" stroke-width="2.8" stroke-linecap="round"/><path d="M20.5 25.5V36.5" stroke="#059669" stroke-width="2.5" stroke-linecap="round"/><path d="M20.5 32.5C20.5 30 22.3 29.5 24.8 29.5H25.5" stroke="#059669" stroke-width="2.5" stroke-linecap="round"/><circle cx="20.5" cy="24.5" r="2.3" fill="#059669"/><circle cx="20.5" cy="37" r="2.3" fill="#059669"/><circle cx="26.2" cy="29.5" r="2.3" fill="#059669"/><path d="M37.5 25.5H45.5" stroke="#059669" stroke-width="2.6" stroke-linecap="round"/><path d="M37.5 31.5H45.5" stroke="#52525B" stroke-width="2.4" stroke-linecap="round"/><path d="M37.5 37H42.8" stroke="#52525B" stroke-width="2.4" stroke-linecap="round"/></svg>';

const FALLBACK_ICON_DARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><rect x="3" y="3" width="58" height="58" rx="15" fill="#20232A" stroke="#333842" stroke-width="2"/><path d="M13 19.5C13 18.119 14.119 17 15.5 17H26C29.314 17 32 19.686 32 23V46.5C30.4 44.8 28.2 43.8 25.6 43.8H15.5C14.119 43.8 13 42.681 13 41.3V19.5Z" fill="#34D399" fill-opacity="0.16"/><path d="M32 23C32 19.686 29.314 17 26 17H15.5C14.119 17 13 18.119 13 19.5V41.3C13 42.681 14.119 43.8 15.5 43.8H25.6C28.2 43.8 30.4 44.8 32 46.5C33.6 44.8 35.8 43.8 38.4 43.8H48.5C49.881 43.8 51 42.681 51 41.3V19.5C51 18.119 49.881 17 48.5 17H38C34.686 17 32 19.686 32 23Z" stroke="#F4F4F5" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><path d="M32 23V46.5" stroke="#F4F4F5" stroke-width="2.8" stroke-linecap="round"/><path d="M20.5 25.5V36.5" stroke="#34D399" stroke-width="2.5" stroke-linecap="round"/><path d="M20.5 32.5C20.5 30 22.3 29.5 24.8 29.5H25.5" stroke="#34D399" stroke-width="2.5" stroke-linecap="round"/><circle cx="20.5" cy="24.5" r="2.3" fill="#34D399"/><circle cx="20.5" cy="37" r="2.3" fill="#34D399"/><circle cx="26.2" cy="29.5" r="2.3" fill="#34D399"/><path d="M37.5 25.5H45.5" stroke="#34D399" stroke-width="2.6" stroke-linecap="round"/><path d="M37.5 31.5H45.5" stroke="#A1A1AA" stroke-width="2.4" stroke-linecap="round"/><path d="M37.5 37H42.8" stroke="#A1A1AA" stroke-width="2.4" stroke-linecap="round"/></svg>';

const FALLBACK_MONO_ICON_LIGHT =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 6.8C12 5.25 10.75 4 9.2 4H3.5C2.95 4 2.5 4.45 2.5 5V17.4C2.5 17.95 2.95 18.4 3.5 18.4H9.1C10.35 18.4 11.4 18.95 12 19.9C12.6 18.95 13.65 18.4 14.9 18.4H20.5C21.05 18.4 21.5 17.95 21.5 17.4V5C21.5 4.45 21.05 4 20.5 4H14.8C13.25 4 12 5.25 12 6.8Z" stroke="#18181B" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 6.8V19.9" stroke="#18181B" stroke-width="1.7" stroke-linecap="round"/><path d="M6.4 8.7V14.2" stroke="#18181B" stroke-width="1.5" stroke-linecap="round"/><path d="M6.4 12.1C6.4 10.95 7.2 10.6 8.6 10.6" stroke="#18181B" stroke-width="1.5" stroke-linecap="round"/><circle cx="6.4" cy="8.2" r="1.2" fill="#18181B"/><circle cx="6.4" cy="14.5" r="1.2" fill="#18181B"/><circle cx="8.9" cy="10.6" r="1.2" fill="#18181B"/><path d="M14.8 9.2H18.4" stroke="#18181B" stroke-width="1.6" stroke-linecap="round"/><path d="M14.8 12.5H18.4" stroke="#18181B" stroke-width="1.5" stroke-linecap="round"/><path d="M14.8 15.4H17.2" stroke="#18181B" stroke-width="1.5" stroke-linecap="round"/></svg>';

const FALLBACK_MONO_ICON_DARK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none"><path d="M12 6.8C12 5.25 10.75 4 9.2 4H3.5C2.95 4 2.5 4.45 2.5 5V17.4C2.5 17.95 2.95 18.4 3.5 18.4H9.1C10.35 18.4 11.4 18.95 12 19.9C12.6 18.95 13.65 18.4 14.9 18.4H20.5C21.05 18.4 21.5 17.95 21.5 17.4V5C21.5 4.45 21.05 4 20.5 4H14.8C13.25 4 12 5.25 12 6.8Z" stroke="#F4F4F5" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 6.8V19.9" stroke="#F4F4F5" stroke-width="1.7" stroke-linecap="round"/><path d="M6.4 8.7V14.2" stroke="#F4F4F5" stroke-width="1.5" stroke-linecap="round"/><path d="M6.4 12.1C6.4 10.95 7.2 10.6 8.6 10.6" stroke="#F4F4F5" stroke-width="1.5" stroke-linecap="round"/><circle cx="6.4" cy="8.2" r="1.2" fill="#F4F4F5"/><circle cx="6.4" cy="14.5" r="1.2" fill="#F4F4F5"/><circle cx="8.9" cy="10.6" r="1.2" fill="#F4F4F5"/><path d="M14.8 9.2H18.4" stroke="#F4F4F5" stroke-width="1.6" stroke-linecap="round"/><path d="M14.8 12.5H18.4" stroke="#F4F4F5" stroke-width="1.5" stroke-linecap="round"/><path d="M14.8 15.4H17.2" stroke="#F4F4F5" stroke-width="1.5" stroke-linecap="round"/></svg>';

async function loadThemedIconPair(
  lightRel: string,
  darkRel: string,
  lightFallback: string,
  darkFallback: string,
): Promise<Icon[]> {
  return Promise.all(
    (["light", "dark"] as const).map(async (theme) => {
      const rel = theme === "dark" ? darkRel : lightRel;
      const fallback = theme === "dark" ? darkFallback : lightFallback;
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
  const [icons, toolIcons, html] = await Promise.all([
    loadThemedIconPair(
      "../assets/icon.svg",
      "../assets/icon-dark.svg",
      FALLBACK_ICON_LIGHT,
      FALLBACK_ICON_DARK,
    ),
    loadThemedIconPair(
      "../assets/composer-icon.svg",
      "../assets/composer-icon-dark.svg",
      FALLBACK_MONO_ICON_LIGHT,
      FALLBACK_MONO_ICON_DARK,
    ),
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
      version: "0.4.3",
      icons,
    });

    registerRepoWikiServer({
      server,
      settingsStore,
      dispatcher,
      html,
      icons,
      toolIcons,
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
