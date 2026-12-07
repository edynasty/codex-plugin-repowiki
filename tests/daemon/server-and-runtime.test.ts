import { describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { LocalSettingsStore } from "../../src/core/settings-store";
import { createHandlers } from "../../src/core/handlers";
import { WikiJobManager } from "../../src/core/rwiki";
import { createRpcDispatcher } from "../../src/daemon/rpc-dispatcher";
import { startDaemonServer } from "../../src/daemon/server";
import {
  createAutoExitMonitor,
  readLiveRuntimeState,
  stopDaemon,
  writeRuntimeState,
} from "../../src/daemon/runtime";

describe("daemon/server security and API routes", () => {
  it("enforces Bearer token and Origin checks, and serves settings, projects, and RPCs on 127.0.0.1", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-daemon-srv-"));
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-home-"));
    const webDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-web-"));
    await fs.writeFile(path.join(webDir, "index.html"), "<html><body>OK</body></html>", "utf8");

    const store = new LocalSettingsStore(path.join(dir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(store, jobs));
    let heartbeats = 0;

    const server = await startDaemonServer({
      settingsStore: store,
      dispatcher,
      codexHome,
      webDistDir: webDir,
      onHeartbeat: () => {
        heartbeats += 1;
      },
    });

    try {
      expect(server.url).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

      // Missing token -> 401
      const noAuth = await fetch(`${server.url}/api/settings`);
      expect(noAuth.status).toBe(401);

      // Evil origin -> 403
      const badOrigin = await fetch(`${server.url}/api/settings`, {
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: "https://evil.example",
        },
      });
      expect(badOrigin.status).toBe(403);

      // Valid auth + localhost origin -> 200
      const okSettings = await fetch(`${server.url}/api/settings`, {
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: server.url,
        },
      });
      expect(okSettings.status).toBe(200);
      const settingsJson = (await okSettings.json()) as { executorMode: string; agentCitationEnabled: boolean };
      expect(settingsJson.executorMode).toBe("codex");
      expect(settingsJson.agentCitationEnabled).toBe(false);

      // PATCH settings enables agentCitationEnabled -> writes AGENTS.md
      const patched = await fetch(`${server.url}/api/settings`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: server.url,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ agentCitationEnabled: true }),
      });
      expect(patched.status).toBe(200);
      const agentsMd = await fs.readFile(path.join(codexHome, "AGENTS.md"), "utf8");
      expect(agentsMd).toContain("<!-- repowiki:begin -->");

      // RPC route
      const rpcRes = await fetch(`${server.url}/api/rpc/repowiki.registry-get`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${server.token}`,
          Origin: server.url,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({}),
      });
      expect(rpcRes.status).toBe(200);

      // Heartbeat route
      const hb = await fetch(`${server.url}/api/heartbeat`, {
        method: "POST",
        headers: { Authorization: `Bearer ${server.token}`, Origin: server.url },
      });
      expect(hb.status).toBe(200);
      expect(heartbeats).toBe(1);

      // Static web index
      const htmlRes = await fetch(`${server.url}/`);
      expect(htmlRes.status).toBe(200);
      expect(await htmlRes.text()).toContain("OK");

      // DNS rebinding Host header rejection (even on GET /)
      const net = await import("node:net");
      const rawResponse = await new Promise<string>((resolve, reject) => {
        const sock = net.connect(server.port, "127.0.0.1", () => {
          sock.write(`GET / HTTP/1.1\r\nHost: evil.attacker.example:${server.port}\r\nConnection: close\r\n\r\n`);
        });
        let data = "";
        sock.setEncoding("utf8");
        sock.on("data", (chunk) => { data += chunk; });
        sock.on("end", () => resolve(data));
        sock.on("error", reject);
      });
      expect(rawResponse).toContain("403");
    } finally {
      await server.close();
      await jobs.shutdownAll();
    }
  });
});

describe("daemon/runtime lifecycle", () => {
  it("writes runtime.json with 0600 permissions and auto-purges stale PIDs", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rt-"));
    const runtimePath = path.join(dir, "runtime.json");
    await writeRuntimeState(
      {
        pid: 999_999_991,
        daemonPort: 59999,
        cdpPort: 19222,
        token: "deadtoken",
        mode: "cdp",
        startedAt: new Date().toISOString(),
      },
      dir,
    );
    if (process.platform !== "win32") {
      const stat = await fs.stat(runtimePath);
      expect(stat.mode & 0o777).toBe(0o600);
    }

    const live = await readLiveRuntimeState(dir);
    expect(live).toBeNull();
    await expect(fs.access(runtimePath)).rejects.toThrow();
  });

  it("stopDaemon refuses to signal an alive unrelated PID whose /api/health fails", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rt-reuse-"));
    const runtimePath = path.join(dir, "runtime.json");
    // Use our own alive process.pid with a non-listening daemonPort to simulate PID reuse
    await writeRuntimeState(
      {
        pid: process.pid,
        daemonPort: 59998,
        cdpPort: 19222,
        token: "stale-reused-pid-token",
        mode: "cdp",
        startedAt: new Date().toISOString(),
      },
      dir,
    );

    const res = await stopDaemon(dir);
    expect(res.stopped).toBe(false);
    await expect(fs.access(runtimePath)).rejects.toThrow();
  });

  it("auto-exits only when CDP detached past grace, no recent heartbeat, no active job, and keepAlive=false", () => {
    let exited = 0;
    let now = 100_000;
    let cdpAttached = true;
    let activeJobs = false;
    let lastHb = 0;

    const monitor = createAutoExitMonitor({
      hasActiveJobs: () => activeJobs,
      getLastHeartbeatMs: () => lastHb,
      isCdpAttached: () => cdpAttached,
      wasCdpEverAttached: () => true,
      keepAlive: false,
      cdpGraceMs: 10_000,
      heartbeatGraceMs: 30_000,
      nowFn: () => now,
      onAutoExit: () => {
        exited += 1;
      },
    });

    monitor.tick();
    expect(exited).toBe(0);

    cdpAttached = false;
    monitor.tick();
    expect(exited).toBe(0);

    // Active job blocks exit
    activeJobs = true;
    now += 15_000;
    monitor.tick();
    expect(exited).toBe(0);

    // Recent browser heartbeat blocks exit
    activeJobs = false;
    lastHb = now - 5_000;
    monitor.tick();
    expect(exited).toBe(0);

    // Stale heartbeat + detached past grace + no active jobs -> auto-exit
    now += 40_000;
    monitor.tick();
    expect(exited).toBe(1);
  });
});
