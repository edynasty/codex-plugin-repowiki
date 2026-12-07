import { afterEach, beforeEach, describe, expect, it } from "vitest";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { WebSocketServer, type WebSocket } from "ws";
import { CdpClient } from "../../src/cdp/client";
import { evaluateCspDecision, probeCspMode } from "../../src/cdp/csp-probe";
import { pickMainPageTarget, TargetWatcher, type CdpTargetInfo } from "../../src/cdp/target-watcher";
import { CdpController } from "../../src/cdp/controller";
import { buildShellScript } from "../../src/injector/shell";
import { createRpcDispatcher } from "../../src/daemon/rpc-dispatcher";
import { LocalSettingsStore } from "../../src/core/settings-store";
import { createHandlers } from "../../src/core/handlers";
import { WikiJobManager } from "../../src/core/rwiki";

interface RecordedCdpCall {
  method: string;
  params: Record<string, unknown>;
}

interface MockCdpHarness {
  port: number;
  calls: RecordedCdpCall[];
  setTargets: (targets: CdpTargetInfo[]) => void;
  setProbeResult: (result: {
    metaCsps: string[];
    frameBlocked: boolean;
    styleBlocked: boolean;
  }) => void;
  emitBindingCalled: (name: string, payload: string) => void;
  disconnectClients: () => void;
  close: () => Promise<void>;
}

async function startMockCdpServer(): Promise<MockCdpHarness> {
  const calls: RecordedCdpCall[] = [];
  let targets: CdpTargetInfo[] = [];
  let probeResult = {
    metaCsps: [] as string[],
    frameBlocked: false,
    styleBlocked: false,
  };
  const sockets = new Set<WebSocket>();

  const server = http.createServer((req, res) => {
    if (req.url === "/json" || req.url === "/json/list") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(targets));
      return;
    }
    if (req.url === "/json/version") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ Browser: "Chrome/158.0.0.0" }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  const wss = new WebSocketServer({ server });
  wss.on("connection", (ws) => {
    sockets.add(ws);
    ws.on("close", () => sockets.delete(ws));
    ws.on("message", (raw) => {
      const msg = JSON.parse(raw.toString("utf8")) as {
        id: number;
        method: string;
        params?: Record<string, unknown>;
      };
      calls.push({ method: msg.method, params: msg.params ?? {} });

      let result: Record<string, unknown> = {};
      if (msg.method === "Runtime.evaluate") {
        const expr = String(msg.params?.expression ?? "");
        if (expr.includes("__codexRepoWikiCspProbe")) {
          result = { result: { type: "object", value: probeResult } };
        } else {
          result = { result: { type: "undefined" } };
        }
      } else if (msg.method === "Page.addScriptToEvaluateOnNewDocument") {
        result = { identifier: "script-1" };
      }
      ws.send(JSON.stringify({ id: msg.id, result }));
    });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
  const addr = server.address();
  if (!addr || typeof addr === "string") throw new Error("Failed to bind mock CDP server");
  const port = addr.port;

  targets = [
    {
      id: "page-main",
      type: "page",
      title: "Codex",
      url: "app://-/index.html",
      webSocketDebuggerUrl: `ws://127.0.0.1:${port}/devtools/page/page-main`,
    },
  ];

  return {
    port,
    calls,
    setTargets(next) {
      targets = next;
    },
    setProbeResult(next) {
      probeResult = next;
    },
    emitBindingCalled(name, payload) {
      const frame = JSON.stringify({
        method: "Runtime.bindingCalled",
        params: { name, payload },
      });
      for (const ws of sockets) {
        if (ws.readyState === ws.OPEN) ws.send(frame);
      }
    },
    disconnectClients() {
      for (const ws of sockets) {
        ws.close();
      }
    },
    async close() {
      for (const ws of sockets) ws.close();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

function assertNoCspBypass(calls: RecordedCdpCall[]): void {
  const forbidden = calls.filter(
    (c) =>
      c.method === "Page.setBypassCSP" ||
      c.method.startsWith("Fetch.") ||
      c.method === "Network.setRequestInterception",
  );
  expect(forbidden).toEqual([]);
}

describe("CDP CSP probe, adaptive controller & target watcher", () => {
  let tmpDir: string;
  let cdpHarness: MockCdpHarness;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-cdp-test-"));
    cdpHarness = await startMockCdpServer();
  });

  afterEach(async () => {
    await cdpHarness.close();
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("Fixture 1 (Permissive CSP): picks iframe mode, never calls Page.setBypassCSP, and generates interactive shell", async () => {
    const decision = evaluateCspDecision(
      { metaCsps: [], frameBlocked: false, styleBlocked: false },
      "http://127.0.0.1:43210",
    );
    expect(decision.mode).toBe("iframe");

    const settingsStore = new LocalSettingsStore(path.join(tmpDir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(settingsStore, jobs));

    const controller = new CdpController({
      cdpPort: cdpHarness.port,
      daemonOrigin: "http://127.0.0.1:43210",
      daemonToken: "test-token",
      injectMode: "auto",
      dispatcher,
      settingsStore,
      listProjects: async () => [],
      shadowBundleSource: "window.__codexRepoWikiMountShadow = () => ({});",
      pollIntervalMs: 40,
    });

    await controller.start();
    await viWaitFor(() => controller.getStatus().attached);

    expect(controller.getStatus().mode).toBe("iframe");
    assertNoCspBypass(cdpHarness.calls);
    expect(
      cdpHarness.calls.some((c) => c.method === "Page.addScriptToEvaluateOnNewDocument"),
    ).toBe(true);

    // Verify shell script embeds shortcut, overlay, sidebar dismiss & postMessage origin check
    const shell = buildShellScript({
      mode: "iframe",
      daemonOrigin: "http://127.0.0.1:43210",
      daemonToken: "test-token",
    });
    expect(shell).toContain("http://127.0.0.1:43210");
    expect(shell).toContain("Shift");
    expect(shell).toContain("Escape");
    expect(shell).toContain("MutationObserver");
    expect(shell).toContain("DOMContentLoaded");
    expect(shell).toContain("defaultPrevented");
    expect(shell).toContain("codex-repowiki-overlay");
    expect(shell).toContain("codex-repowiki-nav-btn");

    await controller.stop();
    await jobs.shutdownAll();
  });

  it("Fixture 2 (frame-src/connect-src blocked, inline style allowed): picks shadow-binding and routes Runtime.bindingCalled RPC", async () => {
    const csp =
      "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-src 'none'; connect-src 'none'";
    cdpHarness.setProbeResult({
      metaCsps: [csp],
      frameBlocked: true,
      styleBlocked: false,
    });

    const decision = evaluateCspDecision(
      { metaCsps: [csp], frameBlocked: true, styleBlocked: false },
      "http://127.0.0.1:43210",
    );
    expect(decision.mode).toBe("shadow-binding");

    // Create a fixture project with overview.md
    const repoDir = path.join(tmpDir, "demo-repo");
    await fs.mkdir(path.join(repoDir, ".rwiki", "knowledge"), { recursive: true });
    await fs.writeFile(
      path.join(repoDir, ".rwiki", "knowledge", "overview.md"),
      "# Demo Repo\nHello from shadow binding!",
      "utf8",
    );

    const settingsStore = new LocalSettingsStore(path.join(tmpDir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(settingsStore, jobs));

    const controller = new CdpController({
      cdpPort: cdpHarness.port,
      daemonOrigin: "http://127.0.0.1:43210",
      daemonToken: "test-token",
      injectMode: "auto",
      dispatcher,
      settingsStore,
      listProjects: async () => [
        { id: "p1", name: "demo-repo", rootPath: repoDir, source: "codex-sqlite" },
      ],
      shadowBundleSource: "/* shadow-bundle-marker */ window.__codexRepoWikiMountShadow = () => ({});",
      pollIntervalMs: 40,
    });

    await controller.start();
    await viWaitFor(() => controller.getStatus().attached);

    expect(controller.getStatus().mode).toBe("shadow-binding");
    assertNoCspBypass(cdpHarness.calls);
    expect(
      cdpHarness.calls.some(
        (c) =>
          c.method === "Runtime.addBinding" &&
          c.params.name === "__codexRepoWikiCall",
      ),
    ).toBe(true);
    expect(
      cdpHarness.calls.some(
        (c) =>
          c.method === "Runtime.evaluate" &&
          String(c.params.expression ?? "").includes("shadow-bundle-marker"),
      ),
    ).toBe(true);

    // Emit an incoming binding RPC call and verify controller delivers result via Runtime.evaluate
    cdpHarness.emitBindingCalled(
      "__codexRepoWikiCall",
      JSON.stringify({
        id: "req-42",
        kind: "rpc",
        name: "repowiki.overview",
        input: { rootPath: repoDir },
      }),
    );

    await viWaitFor(() =>
      cdpHarness.calls.some(
        (c) =>
          c.method === "Runtime.evaluate" &&
          String(c.params.expression ?? "").includes("req-42") &&
          String(c.params.expression ?? "").includes('"ok":true') &&
          String(c.params.expression ?? "").includes('"projectName":"demo-repo"'),
      ),
    );

    // Also verify projects.list and settings.patch via binding
    cdpHarness.emitBindingCalled(
      "__codexRepoWikiCall",
      JSON.stringify({
        id: "req-43",
        kind: "projects.list",
      }),
    );

    await viWaitFor(() =>
      cdpHarness.calls.some(
        (c) =>
          c.method === "Runtime.evaluate" &&
          String(c.params.expression ?? "").includes("req-43") &&
          String(c.params.expression ?? "").includes("demo-repo"),
      ),
    );

    cdpHarness.emitBindingCalled(
      "__codexRepoWikiCall",
      JSON.stringify({
        id: "req-44",
        kind: "settings.patch",
        patch: { defaultLanguage: "en" },
      }),
    );

    await viWaitFor(() =>
      cdpHarness.calls.some(
        (c) =>
          c.method === "Runtime.evaluate" &&
          String(c.params.expression ?? "").includes("req-44") &&
          String(c.params.expression ?? "").includes('"defaultLanguage":"en"'),
      ),
    );

    await controller.stop();
    await jobs.shutdownAll();
  });

  it("Fixture 3 (Ultra-strict CSP blocking frame-src and style-src): degrades to browser-fallback with zero CSP bypass", async () => {
    const csp = "default-src 'self'; frame-src 'none'; style-src 'none'";
    cdpHarness.setProbeResult({
      metaCsps: [csp],
      frameBlocked: true,
      styleBlocked: true,
    });

    const client = new CdpClient();
    await client.connect(`ws://127.0.0.1:${cdpHarness.port}/devtools/page/page-main`);
    const probed = await probeCspMode(client, "http://127.0.0.1:43210");
    await client.close();
    expect(probed.mode).toBe("browser-fallback");

    let fallbackReason: string | null = null;
    const settingsStore = new LocalSettingsStore(path.join(tmpDir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(settingsStore, jobs));

    const controller = new CdpController({
      cdpPort: cdpHarness.port,
      daemonOrigin: "http://127.0.0.1:43210",
      daemonToken: "test-token",
      injectMode: "auto",
      dispatcher,
      settingsStore,
      listProjects: async () => [],
      shadowBundleSource: "",
      pollIntervalMs: 40,
      onFallbackRequired: (reason) => {
        fallbackReason = reason;
      },
    });

    await controller.start();
    await viWaitFor(() => fallbackReason !== null);

    expect(fallbackReason).toBeTruthy();
    expect(controller.getStatus().mode).toBe("browser-fallback");
    assertNoCspBypass(cdpHarness.calls);

    await controller.stop();
    await jobs.shutdownAll();
  });

  it("target-watcher filters DevTools/worker/blank targets and re-attaches after disconnect", async () => {
    const picked = pickMainPageTarget([
      {
        id: "sw-1",
        type: "service_worker",
        title: "sw",
        url: "app://-/sw.js",
        webSocketDebuggerUrl: "ws://127.0.0.1:1/sw",
      },
      {
        id: "dt-1",
        type: "page",
        title: "DevTools",
        url: "devtools://devtools/bundled/inspector.html",
        webSocketDebuggerUrl: "ws://127.0.0.1:1/dt",
      },
      {
        id: "blank-1",
        type: "page",
        title: "",
        url: "about:blank",
        webSocketDebuggerUrl: "ws://127.0.0.1:1/blank",
      },
      {
        id: "main-1",
        type: "page",
        title: "Codex",
        url: "app://-/index.html",
        webSocketDebuggerUrl: "ws://127.0.0.1:1/main",
      },
    ]);
    expect(picked?.id).toBe("main-1");

    const attachedIds: string[] = [];
    let detachedCount = 0;

    const watcher = new TargetWatcher({
      cdpPort: cdpHarness.port,
      pollIntervalMs: 40,
      onTargetAvailable: async (target) => {
        attachedIds.push(target.id);
      },
      onTargetLost: () => {
        detachedCount++;
      },
    });

    watcher.start();
    await viWaitFor(() => attachedIds.length === 1);
    expect(attachedIds[0]).toBe("page-main");

    // Simulate window close -> recreate with new target ID
    cdpHarness.setTargets([]);
    await viWaitFor(() => detachedCount === 1);

    cdpHarness.setTargets([
      {
        id: "page-main-2",
        type: "page",
        title: "Codex",
        url: "app://-/index.html",
        webSocketDebuggerUrl: `ws://127.0.0.1:${cdpHarness.port}/devtools/page/page-main-2`,
      },
    ]);
    await viWaitFor(() => attachedIds.length === 2);
    expect(attachedIds[1]).toBe("page-main-2");

    let attempts = 0;
    const retryWatcher = new TargetWatcher({
      cdpPort: cdpHarness.port,
      pollIntervalMs: 30,
      onTargetAvailable: async () => {
        attempts += 1;
        if (attempts === 1) {
          throw new Error("transient attach failure");
        }
      },
    });
    retryWatcher.start();
    await viWaitFor(() => attempts >= 2);
    retryWatcher.stop();

    watcher.stop();
  });
});

async function viWaitFor(predicate: () => boolean, timeoutMs = 3000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("Timed out waiting for condition");
}
