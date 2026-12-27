import { z } from "zod";
// Must run before schema parsing under strict MCP App iframe CSP (no 'unsafe-eval').
z.config({ jitless: true });

import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { OpenAIExtensions, type OpenAIOccludingRects } from "@openai/mcp-extensions/app";
import { buildTheme } from "../shim/theme";
import { McpAppTransport } from "../shim/transport";
import { RepoWikiApp, type HostChromeInsets } from "../web/App";

function readCssVarsFromHost(hostContext: Record<string, unknown> | undefined): Record<string, string> {
  const vars: Record<string, string> = {};
  const styles = hostContext?.styles as
    | { variables?: Record<string, string | undefined> }
    | undefined;
  if (styles?.variables && typeof styles.variables === "object") {
    for (const [k, v] of Object.entries(styles.variables)) {
      if (typeof v === "string" && v.trim()) {
        vars[k] = v.trim();
      }
    }
  }
  return vars;
}

function detectInitialThemeMode(): "light" | "dark" {
  const attr = (document.documentElement.dataset.theme || "").toLowerCase();
  if (attr === "light") return "light";
  if (attr === "dark") return "dark";
  if (window.matchMedia?.("(prefers-color-scheme: light)").matches) {
    return "light";
  }
  return "dark";
}

function computeHostChromeInsets(
  hostContext: Record<string, unknown> | undefined,
  occludingRects: OpenAIOccludingRects | undefined,
  inHostIframe: boolean,
): HostChromeInsets {
  const vw = typeof window !== "undefined" ? window.innerWidth : 0;
  const vh = typeof window !== "undefined" ? window.innerHeight : 0;
  let topRightClearance = 0;
  let bottomClearance = 0;

  if (Array.isArray(occludingRects) && vw > 0 && vh > 0) {
    for (const rect of occludingRects) {
      if (
        typeof rect.x !== "number" ||
        typeof rect.y !== "number" ||
        typeof rect.width !== "number" ||
        typeof rect.height !== "number"
      ) {
        continue;
      }
      // Top-right host overlay (e.g., Codex modal close '×' or expand controls)
      if (rect.y < 64 && rect.x + rect.width >= vw * 0.5) {
        const rightInset = Math.max(0, vw - rect.x) + 10;
        if (rightInset > topRightClearance) {
          topRightClearance = Math.min(Math.round(rightInset), Math.round(vw * 0.45));
        }
      }
      // Bottom host overlay (e.g., floating chat composer in fullscreen mode)
      if (rect.y + rect.height > vh - 160 && rect.height > 20) {
        const bottomInset = Math.max(0, vh - rect.y) + 8;
        if (bottomInset > bottomClearance) {
          bottomClearance = Math.min(Math.round(bottomInset), Math.round(vh * 0.4));
        }
      }
    }
  }

  // Codex Desktop overlays a top-right close '×' button over inline/settings-launched modals
  // even when openai/occludingRects is omitted. Reserve a safe clearance zone so our header
  // buttons never collide with it.
  const displayMode = typeof hostContext?.displayMode === "string" ? hostContext.displayMode : "";
  const surface = document.documentElement.dataset.surface ?? "";
  if (
    inHostIframe &&
    topRightClearance < 44 &&
    (displayMode === "inline" || surface === "settings" || (vw > 0 && vw < 760))
  ) {
    topRightClearance = 44;
  }

  return { topRightClearance, bottomClearance };
}

function bootstrap() {
  const inHostIframe = window.parent !== window;
  const app = new App(
    { name: "repowiki", version: "0.4.2" },
    { tools: {} },
    { autoResize: false },
  );
  // Attach OpenAI MCP Extensions bridge (occluding rects, deep links, model context, messaging)
  const openai = new OpenAIExtensions(app);

  // Wire <ExternalLink> clicks through MCP App host openLink when running inside Codex iframe
  (
    globalThis as { __repowikiOpenExternalLink?: (url: string) => void }
  ).__repowikiOpenExternalLink = (url: string) => {
    void app.openLink({ url }).catch(() => {
      window.open(url, "_blank", "noopener,noreferrer");
    });
  };

  let resolveReady!: () => void;
  let rejectReady!: (err: unknown) => void;
  const readyPromise = new Promise<void>((res, rej) => {
    resolveReady = res;
    rejectReady = rej;
  });

  const transport = new McpAppTransport(app, readyPromise);
  let lastHostContext: Record<string, unknown> | undefined;
  let hostForcedTheme = false;
  let currentInsets = computeHostChromeInsets(undefined, undefined, inHostIframe);
  const insetListeners = new Set<(insets: HostChromeInsets) => void>();

  const updateInsets = (ctx?: Record<string, unknown>) => {
    const next = computeHostChromeInsets(
      ctx ?? lastHostContext,
      openai.occludingRects,
      inHostIframe,
    );
    if (
      next.topRightClearance === currentInsets.topRightClearance &&
      next.bottomClearance === currentInsets.bottomClearance
    ) {
      return;
    }
    currentInsets = next;
    document.documentElement.style.setProperty(
      "--repowiki-top-right-clearance",
      `${next.topRightClearance}px`,
    );
    document.documentElement.style.setProperty(
      "--repowiki-bottom-clearance",
      `${next.bottomClearance}px`,
    );
    for (const fn of insetListeners) {
      fn(next);
    }
  };

  const applyHostContextToDom = (hostContext: Record<string, unknown> | undefined) => {
    if (!hostContext) return;
    lastHostContext = hostContext;
    const themeVal = hostContext.theme;
    const vars = readCssVarsFromHost(hostContext);
    if (themeVal === "light" || themeVal === "dark") {
      hostForcedTheme = true;
      document.documentElement.dataset.theme = themeVal;
      document.documentElement.style.colorScheme = themeVal;
      transport.emitTheme(themeVal, vars);
    } else if (Object.keys(vars).length > 0) {
      transport.emitTheme(detectInitialThemeMode(), vars);
    }

    const insets = hostContext.safeAreaInsets as
      | { top?: number; right?: number; bottom?: number; left?: number }
      | undefined;
    if (insets && typeof insets === "object") {
      for (const side of ["top", "right", "bottom", "left"] as const) {
        const value = insets[side];
        if (typeof value === "number" && Number.isFinite(value)) {
          document.documentElement.style.setProperty(
            `--safe-area-${side}`,
            `${Math.max(0, value)}px`,
          );
        }
      }
    }

    updateInsets(hostContext);
  };

  app.onhostcontextchanged = (ctx) => {
    applyHostContextToDom(ctx as unknown as Record<string, unknown>);
  };

  app.ontoolinput = (params) => {
    const args = (params as { arguments?: Record<string, unknown> } | undefined)?.arguments;
    const rootPath = typeof args?.rootPath === "string" ? args.rootPath.trim() : "";
    if (rootPath) {
      transport.emitActiveProject(rootPath);
    }
  };

  app.ontoolresult = (params) => {
    const structured = (
      params as { structuredContent?: Record<string, unknown> } | undefined
    )?.structuredContent;
    const rootPath = typeof structured?.rootPath === "string" ? structured.rootPath.trim() : "";
    if (rootPath) {
      transport.emitActiveProject(rootPath);
    }
  };

  window.addEventListener("resize", () => updateInsets());

  const mediaQuery = window.matchMedia?.("(prefers-color-scheme: dark)");
  mediaQuery?.addEventListener?.("change", (ev) => {
    if (hostForcedTheme) return;
    const nextMode = ev.matches ? "dark" : "light";
    document.documentElement.dataset.theme = nextMode;
    document.documentElement.style.colorScheme = nextMode;
    transport.emitTheme(nextMode, readCssVarsFromHost(lastHostContext));
  });

  if (inHostIframe) {
    app
      .connect()
      .then(() => {
        applyHostContextToDom(
          app.getHostContext() as unknown as Record<string, unknown> | undefined,
        );
        resolveReady();
      })
      .catch((err) => {
        rejectReady(err);
      });
  } else {
    resolveReady();
  }

  const rootEl = document.getElementById("root");
  if (!rootEl) return;

  const initialMode = detectInitialThemeMode();
  document.documentElement.dataset.theme = initialMode;
  document.documentElement.style.colorScheme = initialMode;
  document.documentElement.style.setProperty(
    "--repowiki-top-right-clearance",
    `${currentInsets.topRightClearance}px`,
  );
  document.documentElement.style.setProperty(
    "--repowiki-bottom-clearance",
    `${currentInsets.bottomClearance}px`,
  );

  const initialView =
    document.documentElement.dataset.initialView === "settings" ? "settings" : "wiki";

  createRoot(rootEl).render(
    React.createElement(RepoWikiApp, {
      transport,
      initialTheme: buildTheme(initialMode),
      embedded: false,
      initialView,
      initialHostInsets: currentInsets,
      subscribeHostInsets: (cb: (insets: HostChromeInsets) => void) => {
        insetListeners.add(cb);
        return () => {
          insetListeners.delete(cb);
        };
      },
    }),
  );
}

bootstrap();
