import { z } from "zod";
// Must run before schema parsing under strict MCP App iframe CSP (no 'unsafe-eval').
z.config({ jitless: true });

import React from "react";
import { createRoot } from "react-dom/client";
import { App } from "@modelcontextprotocol/ext-apps";
import { OpenAIExtensions } from "@openai/mcp-extensions/app";
import { buildTheme } from "../shim/theme";
import { McpAppTransport } from "../shim/transport";
import { RepoWikiApp } from "../web/App";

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

function applyHostContextToDom(
  hostContext: Record<string, unknown> | undefined,
  transport: McpAppTransport,
): void {
  if (!hostContext) return;
  const themeVal = hostContext.theme;
  const vars = readCssVarsFromHost(hostContext);
  if (themeVal === "light" || themeVal === "dark") {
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
}

function bootstrap() {
  const app = new App(
    { name: "repowiki", version: "0.3.2" },
    { tools: {} },
    { autoResize: false },
  );
  // Attach OpenAI MCP Extensions bridge (deep links, model context, messaging, etc.)
  const openai = new OpenAIExtensions(app);
  void openai;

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

  app.onhostcontextchanged = (ctx) => {
    applyHostContextToDom(ctx as unknown as Record<string, unknown>, transport);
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

  if (window.parent !== window) {
    app
      .connect()
      .then(() => {
        applyHostContextToDom(
          app.getHostContext() as unknown as Record<string, unknown> | undefined,
          transport,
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

  createRoot(rootEl).render(
    React.createElement(RepoWikiApp, {
      transport,
      initialTheme: buildTheme(initialMode),
      embedded: false,
    }),
  );
}

bootstrap();
