import React from "react";
import { z } from "zod";
import { createRoot } from "react-dom/client";
import { HttpTransport } from "../shim/transport";
import { buildTheme } from "../shim/theme";
import { RepoWikiApp } from "./App";

z.config({ jitless: true });

const params = new URLSearchParams(window.location.search);
const token = params.get("token") || "";
const embedded = params.get("embedded") === "1";
const initialRoot = params.get("rootPath") || null;
const initialMode = params.get("theme") === "light" ? "light" : params.get("theme") === "dark" ? "dark" : undefined;

// Strip token from browser address bar after capturing in memory
if (params.has("token")) {
  params.delete("token");
  const cleanSearch = params.toString();
  const cleanUrl = `${window.location.pathname}${cleanSearch ? `?${cleanSearch}` : ""}${window.location.hash}`;
  window.history.replaceState(null, "", cleanUrl);
}

const transport = new HttpTransport({
  baseUrl: window.location.origin,
  token,
  initialActiveProjectPath: initialRoot,
});

if (embedded) {
  window.addEventListener("message", (event) => {
    if (event.source !== window.parent) return;
    const data = event.data as
      | { type?: string; rootPath?: string | null; mode?: "light" | "dark"; vars?: Record<string, string> }
      | undefined;
    if (!data || typeof data !== "object") return;
    if (data.type === "codex-repowiki:active-project") {
      transport.emitActiveProject(data.rootPath ?? null);
    } else if (data.type === "codex-repowiki:theme" && (data.mode === "light" || data.mode === "dark")) {
      transport.emitTheme(data.mode, data.vars ?? {});
    }
  });
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <React.StrictMode>
      <RepoWikiApp
        transport={transport}
        initialTheme={initialMode ? buildTheme(initialMode) : undefined}
        embedded={embedded}
        onHeartbeat={!embedded ? () => void transport.sendHeartbeat() : undefined}
        onRequestClose={
          embedded
            ? () => window.parent.postMessage({ type: "codex-repowiki:close" }, "*")
            : undefined
        }
      />
    </React.StrictMode>,
  );
}
