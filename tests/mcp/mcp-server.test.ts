import * as fs from "node:fs/promises";
import * as path from "node:path";
import { spawn } from "node:child_process";
import { describe, expect, it } from "vitest";
import { parseCliArgs, resolveDefaultPluginSource } from "../../src/cli";
import {
  REPOWIKI_GLOBAL_UI_URI,
  REPOWIKI_SETTINGS_UI_URI,
  REPOWIKI_THREAD_UI_URI,
} from "../../src/mcp/register";
import { McpAppTransport, type McpAppInvoker } from "../../src/shim/transport";

interface JsonRpcResponse {
  jsonrpc: "2.0";
  id?: number;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

class StdioMcpClient {
  private readonly child;
  private buffer = "";
  private nextId = 1;
  private readonly pending = new Map<
    number,
    { resolve: (msg: JsonRpcResponse) => void; reject: (err: Error) => void }
  >();
  public stderr = "";

  constructor(serverScript: string) {
    this.child = spawn(process.execPath, [serverScript], {
      stdio: ["pipe", "pipe", "pipe"],
      env: { ...process.env },
    });

    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      this.buffer += chunk;
      let idx = this.buffer.indexOf("\n");
      while (idx !== -1) {
        const line = this.buffer.slice(0, idx).trim();
        this.buffer = this.buffer.slice(idx + 1);
        if (line) {
          try {
            const msg = JSON.parse(line) as JsonRpcResponse;
            if (typeof msg.id === "number") {
              const entry = this.pending.get(msg.id);
              if (entry) {
                this.pending.delete(msg.id);
                entry.resolve(msg);
              }
            }
          } catch {
            // ignore non-JSON lines if any
          }
        }
        idx = this.buffer.indexOf("\n");
      }
    });

    this.child.stderr.setEncoding("utf8");
    this.child.stderr.on("data", (chunk: string) => {
      this.stderr += chunk;
    });
  }

  request(method: string, params?: Record<string, unknown>, timeoutMs = 10_000): Promise<JsonRpcResponse> {
    const id = this.nextId++;
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id,
      method,
      ...(params !== undefined ? { params } : {}),
    });

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`MCP request "${method}" timed out. stderr=${this.stderr}`));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });

      this.child.stdin.write(`${payload}\n`);
    });
  }

  notify(method: string, params?: Record<string, unknown>): void {
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      method,
      ...(params !== undefined ? { params } : {}),
    });
    this.child.stdin.write(`${payload}\n`);
  }

  async close(): Promise<void> {
    this.child.stdin.end();
    this.child.kill("SIGTERM");
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        this.child.kill("SIGKILL");
        resolve();
      }, 2000);
      this.child.once("exit", () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

describe("McpAppTransport", () => {
  it("gates calls on readyPromise and unwraps structuredContent payloads", async () => {
    const calls: Array<{ name: string; arguments?: Record<string, unknown> }> = [];
    let releaseReady!: () => void;
    const readyPromise = new Promise<void>((resolve) => {
      releaseReady = resolve;
    });

    const invoker: McpAppInvoker = {
      async callServerTool(params) {
        calls.push(params);
        if (params.name === "repowiki.rpc") {
          return {
            structuredContent: { data: { ok: true, count: 3 } },
          };
        }
        if (params.name === "repowiki.getSettings") {
          return {
            structuredContent: {
              settings: { rwikiPath: "/usr/local/bin/rwiki", concurrency: 4 },
            },
          };
        }
        if (params.name === "repowiki.updateSettings") {
          return {
            content: [
              {
                type: "text",
                text: JSON.stringify({
                  settings: { rwikiPath: "/opt/rwiki", concurrency: 6 },
                }),
              },
            ],
          };
        }
        if (params.name === "repowiki.listProjects") {
          return {
            structuredContent: {
              projects: [{ id: "p1", name: "demo", rootPath: "/tmp/demo", source: "codex" }],
            },
          };
        }
        return { isError: true, content: [{ type: "text", text: "boom" }] };
      },
    };

    const transport = new McpAppTransport(invoker, readyPromise);
    const pendingRpc = transport.callRpcByName("wiki.status", { rootPath: "/tmp/demo" });
    expect(calls).toHaveLength(0);

    releaseReady();
    const rpcRes = await pendingRpc;
    expect(rpcRes).toEqual({ ok: true, count: 3 });
    expect(calls[0]).toEqual({
      name: "repowiki.rpc",
      arguments: { name: "wiki.status", input: { rootPath: "/tmp/demo" } },
    });

    const settings = await transport.getSettings();
    expect(settings.rwikiPath).toBe("/usr/local/bin/rwiki");

    const updated = await transport.updateSettings({ concurrency: 6 });
    expect(updated.concurrency).toBe(6);

    const projects = await transport.listProjects();
    expect(projects).toHaveLength(1);
    expect(projects[0]?.name).toBe("demo");
  });

  it("throws when MCP tool returns isError=true", async () => {
    const transport = new McpAppTransport({
      async callServerTool() {
        return {
          isError: true,
          content: [{ type: "text", text: "Invalid rootPath" }],
        };
      },
    });
    await expect(transport.callRpcByName("wiki.overview", {})).rejects.toThrow("Invalid rootPath");
  });
});

describe("CLI install-plugin helpers", () => {
  it("parses install-plugin and --source flag", () => {
    const parsed = parseCliArgs(["install-plugin", "--source", "./local-repo"]);
    expect(parsed.command).toBe("install-plugin");
    expect(parsed.pluginSource).toBe("./local-repo");
  });

  it("resolves local package root when not running inside _npx", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const resolved = await resolveDefaultPluginSource(repoRoot);
    expect(resolved).toBe(repoRoot);

    const npxResolved = await resolveDefaultPluginSource("/tmp/_npx/abc123/node_modules/codex-plugin-repowiki");
    expect(npxResolved).toBe("https://github.com/edynasty/codex-plugin-repowiki");
  });
});

describe("Bundled Native Codex Plugin MCP Server (stdio e2e)", () => {
  it("serves MCP Extensions entrypoints, UI HTML resources, and bridge tools", async () => {
    const serverPath = path.resolve(import.meta.dirname, "..", "..", "plugin", "dist", "server.js");
    const client = new StdioMcpClient(serverPath);

    try {
      const init = await client.request("initialize", {
        protocolVersion: "2025-11-25",
        capabilities: {},
        clientInfo: { name: "vitest-mcp-client", version: "1.0.0" },
      });
      expect(init.error).toBeUndefined();
      const serverInfo = (init.result?.serverInfo ?? {}) as { name?: string; version?: string };
      expect(serverInfo.name).toBe("repowiki");
      expect(serverInfo.version).toBe("0.4.4");

      client.notify("notifications/initialized");

      const toolsRes = await client.request("tools/list");
      expect(toolsRes.error).toBeUndefined();
      const tools = (toolsRes.result?.tools ?? []) as Array<{
        name: string;
        icons?: Array<{ src?: string; theme?: string; mimeType?: string }>;
        annotations?: {
          readOnlyHint?: boolean;
          destructiveHint?: boolean;
          openWorldHint?: boolean;
        };
        _meta?: Record<string, unknown>;
      }>;
      const byName = new Map(tools.map((t) => [t.name, t]));

      // Every RepoWiki tool declares explicit boolean MCP review annotations
      for (const tool of tools.filter((t) => t.name.startsWith("repowiki."))) {
        expect(typeof tool.annotations?.readOnlyHint).toBe("boolean");
        expect(typeof tool.annotations?.destructiveHint).toBe("boolean");
        expect(typeof tool.annotations?.openWorldHint).toBe("boolean");
      }

      // 1. Global sidebar + thread side-panel + rwiki setup MCP Extensions entrypoints
      const browse = byName.get("repowiki.browse");
      expect(browse).toBeDefined();
      expect((browse?._meta?.ui as { resourceUri?: string; visibility?: string[] })?.resourceUri).toBe(
        REPOWIKI_GLOBAL_UI_URI,
      );
      expect((browse?._meta?.["openai/ui"] as { entrypoints?: Array<{ type: string }> })?.entrypoints).toEqual([
        { type: "global" },
      ]);
      expect(browse?.icons?.map((i) => i.theme)).toEqual(["light", "dark"]);

      const panel = byName.get("repowiki.panel");
      expect(panel).toBeDefined();
      expect((panel?._meta?.ui as { resourceUri?: string })?.resourceUri).toBe(REPOWIKI_THREAD_UI_URI);
      expect((panel?._meta?.["openai/ui"] as { entrypoints?: Array<{ type: string }> })?.entrypoints).toEqual([
        { type: "thread" },
      ]);

      const setup = byName.get("repowiki.setup");
      expect(setup).toBeDefined();
      expect((setup?._meta?.ui as { resourceUri?: string; visibility?: string[] })?.resourceUri).toBe(
        REPOWIKI_SETTINGS_UI_URI,
      );

      // 2. App-only bridge tools & model-callable wiki/rwiki tools
      for (const expectedTool of [
        "repowiki.rpc",
        "repowiki.getSettings",
        "repowiki.updateSettings",
        "repowiki.listProjects",
        "repowiki.overview",
        "repowiki.search",
        "repowiki.read",
        "repowiki.rwikiStatus",
        "repowiki.setup",
      ]) {
        expect(byName.has(expectedTool)).toBe(true);
      }

      // 3. UI resources return full self-contained MCP App HTML with fullscreen display mode
      const globalResource = await client.request("resources/read", {
        uri: REPOWIKI_GLOBAL_UI_URI,
      });
      expect(globalResource.error).toBeUndefined();
      const globalContents = (globalResource.result?.contents ?? []) as Array<{
        uri: string;
        mimeType?: string;
        text?: string;
        _meta?: Record<string, unknown>;
      }>;
      expect(globalContents[0]?.mimeType).toBe("text/html;profile=mcp-app");
      expect(globalContents[0]?.text).toContain('data-surface="global"');
      expect(globalContents[0]?.text).toContain('data-initial-view="wiki"');
      expect(globalContents[0]?.text).toContain('name="color-scheme"');
      expect(globalContents[0]?.text).toContain("<script>");
      expect(globalContents[0]?._meta?.["openai/ui"]).toEqual({
        preferredDisplayMode: "fullscreen",
        availableDisplayModes: ["fullscreen", "inline"],
      });

      const threadResource = await client.request("resources/read", {
        uri: REPOWIKI_THREAD_UI_URI,
      });
      expect(threadResource.error).toBeUndefined();
      const threadContents = (threadResource.result?.contents ?? []) as Array<{
        text?: string;
        _meta?: Record<string, unknown>;
      }>;
      expect(threadContents[0]?.text).toContain('data-surface="thread"');
      expect(threadContents[0]?._meta?.["openai/ui"]).toEqual({
        preferredDisplayMode: "fullscreen",
        availableDisplayModes: ["fullscreen", "inline"],
      });

      const settingsResource = await client.request("resources/read", {
        uri: REPOWIKI_SETTINGS_UI_URI,
      });
      expect(settingsResource.error).toBeUndefined();
      const settingsContents = (settingsResource.result?.contents ?? []) as Array<{
        text?: string;
        _meta?: Record<string, unknown>;
      }>;
      expect(settingsContents[0]?.text).toContain('data-surface="settings"');
      expect(settingsContents[0]?.text).toContain('data-initial-view="settings"');
      expect(settingsContents[0]?._meta?.["openai/ui"]).toEqual({
        preferredDisplayMode: "fullscreen",
        availableDisplayModes: ["fullscreen", "inline"],
      });

      // 3b. Native Codex Plugin Settings schema includes rwiki CLI group & setup tool
      const nativeSettingsRead = await client.request("tools/call", {
        name: "settings.read",
        arguments: {},
      });
      expect(nativeSettingsRead.error).toBeUndefined();
      const nativeLayout = (
        nativeSettingsRead.result?.structuredContent as {
          layout?: Array<{ title?: string; items?: Array<{ kind?: string; tool?: string }> }>;
        }
      )?.layout;
      expect(nativeLayout?.some((g) => g.title === "rwiki CLI")).toBe(true);
      expect(
        nativeLayout?.some((g) =>
          g.items?.some((item) => item.kind === "tool" && item.tool === "repowiki.setup"),
        ),
      ).toBe(true);

      // 3c. rwikiStatus tool executes cleanly over stdio
      const rwikiStatusRes = await client.request("tools/call", {
        name: "repowiki.rwikiStatus",
        arguments: {},
      });
      expect(rwikiStatusRes.error).toBeUndefined();
      expect((rwikiStatusRes.result?.isError as boolean | undefined) ?? false).toBe(false);
      const rwikiStatusData = (
        rwikiStatusRes.result?.structuredContent as {
          rwiki?: { available?: boolean; latestTag?: string; updateAvailable?: boolean };
        }
      )?.rwiki;
      expect(typeof rwikiStatusData?.available).toBe("boolean");
      expect(typeof rwikiStatusData?.latestTag).toBe("string");
      expect(typeof rwikiStatusData?.updateAvailable).toBe("boolean");

      // 4. Bridge tools execute cleanly over stdio
      const settingsRes = await client.request("tools/call", {
        name: "repowiki.getSettings",
        arguments: {},
      });
      expect(settingsRes.error).toBeUndefined();
      expect((settingsRes.result?.isError as boolean | undefined) ?? false).toBe(false);
      const structuredSettings = settingsRes.result?.structuredContent as {
        settings?: { concurrency?: number };
      };
      expect(typeof structuredSettings?.settings?.concurrency).toBe("number");

      const projectsRes = await client.request("tools/call", {
        name: "repowiki.listProjects",
        arguments: {},
      });
      expect(projectsRes.error).toBeUndefined();
      expect((projectsRes.result?.isError as boolean | undefined) ?? false).toBe(false);
      const structuredProjects = projectsRes.result?.structuredContent as {
        projects?: unknown[];
      };
      expect(Array.isArray(structuredProjects?.projects)).toBe(true);

      // 5. v0.3.1 RPCs work cleanly through repowiki.rpc bridge
      const registryRes = await client.request("tools/call", {
        name: "repowiki.rpc",
        arguments: { name: "repowiki.registry-get", input: {} },
      });
      expect(registryRes.error).toBeUndefined();
      expect((registryRes.result?.isError as boolean | undefined) ?? false).toBe(false);
      const registryData = (
        registryRes.result?.structuredContent as {
          data?: { ignoredWorkspaces?: unknown[] };
        }
      )?.data;
      expect(Array.isArray(registryData?.ignoredWorkspaces)).toBe(true);

      // 6. Model-callable repowiki.overview tool dispatches repowiki.overview cleanly (not Unknown RPC)
      const repoRoot = path.resolve(import.meta.dirname, "..", "..");
      const overviewRes = await client.request("tools/call", {
        name: "repowiki.overview",
        arguments: { rootPath: repoRoot },
      });
      expect(overviewRes.error).toBeUndefined();
      expect((overviewRes.result?.isError as boolean | undefined) ?? false).toBe(false);
      const overviewData = (
        overviewRes.result?.structuredContent as {
          overview?: { rootPath?: string; initialized?: boolean };
        }
      )?.overview;
      expect(typeof overviewData?.initialized).toBe("boolean");
      expect(typeof overviewData?.rootPath).toBe("string");
    } finally {
      await client.close();
    }

    expect(client.stderr).not.toContain("fatal");
  });

  it("ships theme-adaptive plugin manifest icons for both light and dark Codex themes", async () => {
    const pluginRoot = path.resolve(import.meta.dirname, "..", "..", "plugin");
    const manifest = JSON.parse(
      await fs.readFile(path.join(pluginRoot, ".codex-plugin", "plugin.json"), "utf8"),
    ) as {
      interface?: {
        logo?: string;
        logoDark?: string;
        composerIcon?: string;
        composerIconDark?: string;
        brandColor?: string;
        brandColorDark?: string;
      };
    };

    expect(manifest.interface?.logo).toBe("./assets/icon.svg");
    expect(manifest.interface?.logoDark).toBe("./assets/icon-dark.svg");
    expect(manifest.interface?.composerIcon).toBe("./assets/icon.svg");
    expect(manifest.interface?.composerIconDark).toBe("./assets/icon-dark.svg");
    expect(manifest.interface?.brandColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
    expect(manifest.interface?.brandColorDark).toMatch(/^#[0-9A-Fa-f]{6}$/);

    const [lightLogo, darkLogo, lightComposer, darkComposer] = await Promise.all([
      fs.readFile(path.join(pluginRoot, "assets", "icon.svg"), "utf8"),
      fs.readFile(path.join(pluginRoot, "assets", "icon-dark.svg"), "utf8"),
      fs.readFile(path.join(pluginRoot, "assets", "composer-icon.svg"), "utf8"),
      fs.readFile(path.join(pluginRoot, "assets", "composer-icon-dark.svg"), "utf8"),
    ]);

    expect(lightLogo).toContain("#18181B");
    expect(lightLogo).toContain("#059669");
    expect(lightLogo).not.toContain("prefers-color-scheme");
    expect(darkLogo).toContain("#F4F4F5");
    expect(darkLogo).toContain("#34D399");
    expect(lightComposer).toContain("#18181B");
    expect(lightComposer).not.toContain("prefers-color-scheme");
    expect(darkComposer).toContain("#F4F4F5");
  });
});
