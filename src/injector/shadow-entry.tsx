import React from "react";
import { z } from "zod";
import { render as rnWebRender } from "react-native-web";
import type { Root } from "react-dom/client";
import { CdpBindingTransport, type BindingResponseEnvelope } from "../shim/transport";
import { buildTheme } from "../shim/theme";
import { RepoWikiApp } from "../web/App";

// Disable Zod v4 JIT code generation (`new Function`) so parsing works under strict
// Electron CSP (`script-src 'self'` without `'unsafe-eval'`).
z.config({ jitless: true });

export interface ShadowMountOptions {
  sendBinding: (payloadJson: string) => void;
  initialMode?: "light" | "dark";
  initialVars?: Record<string, string>;
  initialRootPath?: string | null;
  onRequestClose?: () => void;
}

export interface ShadowMountHandle {
  deliver: (id: string, envelope: BindingResponseEnvelope) => void;
  setActiveProject: (rootPath: string | null) => void;
  setTheme: (mode: "light" | "dark", vars?: Record<string, string>) => void;
  unmount: () => void;
}

export function mountShadowRepoWiki(
  shadowRoot: ShadowRoot,
  opts: ShadowMountOptions,
): ShadowMountHandle {
  const container = document.createElement("div");
  container.style.cssText =
    "width:100%;height:100%;display:flex;flex-direction:column;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;";
  shadowRoot.appendChild(container);

  const portalHost = document.createElement("div");
  shadowRoot.appendChild(portalHost);

  const transport = new CdpBindingTransport(opts.sendBinding);
  if (opts.initialRootPath) {
    transport.emitActiveProject(opts.initialRootPath);
  }

  // react-native-web's render() calls createSheet(container), which attaches and
  // maintains <style id="react-native-stylesheet"> natively inside shadowRoot
  // (including CSSStyleSheet.insertRule() updates).
  const root = rnWebRender(
    <RepoWikiApp
      transport={transport}
      initialTheme={buildTheme(opts.initialMode ?? "dark", opts.initialVars ?? {})}
      embedded={true}
      portalContainer={portalHost}
      onRequestClose={opts.onRequestClose}
    />,
    container,
  ) as Root;

  return {
    deliver: (id, envelope) => transport.deliver(id, envelope),
    setActiveProject: (rootPath) => transport.emitActiveProject(rootPath),
    setTheme: (mode, vars) => transport.emitTheme(mode, vars ?? {}),
    unmount: () => {
      root.unmount();
    },
  };
}

declare global {
  interface Window {
    __codexRepoWikiMountShadow?: typeof mountShadowRepoWiki;
  }
}

if (typeof window !== "undefined") {
  window.__codexRepoWikiMountShadow = mountShadowRepoWiki;
}
