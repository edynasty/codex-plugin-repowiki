import * as crypto from "node:crypto";
import * as fs from "node:fs/promises";
import * as http from "node:http";
import type { AddressInfo } from "node:net";
import * as path from "node:path";
import { syncAgentCitationBlock } from "../codex/agent-citation";
import { discoverCodexProjects } from "../codex/project-discovery";
import { syncSettingsToRwikiConfig } from "../core/rwiki";
import type { LocalSettingsStore } from "../core/settings-store";
import { readWorkspaceRegistry } from "../core/workspace-registry";
import type { DiscoveredProject } from "../shared/protocol";
import type { RepoWikiSettingsValues } from "../shared/settings";
import {
  RpcNotFoundError,
  RpcValidationError,
  type RpcDispatcher,
} from "./rpc-dispatcher";

export interface DaemonServerOptions {
  port?: number;
  token?: string;
  webDistDir?: string;
  settingsStore: LocalSettingsStore;
  dispatcher: RpcDispatcher;
  codexHome?: string;
  onHeartbeat?: () => void;
  getCdpStatus?: () => { attached: boolean; mode: string | null; targetTitle: string | null };
}

export interface RunningDaemonServer {
  port: number;
  token: string;
  url: string;
  close(): Promise<void>;
}

const MIME_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
};

function safeEqualToken(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, "utf8");
  const b = Buffer.from(expected, "utf8");
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function isAllowedHost(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return false;
  const normalized = hostHeader.trim().toLowerCase();
  return (
    normalized === `127.0.0.1:${port}` ||
    normalized === `localhost:${port}` ||
    normalized === `[::1]:${port}`
  );
}

function isAllowedOrigin(origin: string | undefined, port: number): boolean {
  if (!origin) return true;
  return (
    origin === `http://127.0.0.1:${port}` ||
    origin === `http://localhost:${port}`
  );
}

async function readJsonBody(req: http.IncomingMessage, maxBytes = 2 * 1024 * 1024): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new Error("Request body too large");
    }
    chunks.push(buf);
  }
  const text = Buffer.concat(chunks).toString("utf8").trim();
  if (!text) return {};
  return JSON.parse(text) as unknown;
}

function sendJson(res: http.ServerResponse, status: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

function executorFingerprint(v: RepoWikiSettingsValues): string {
  return JSON.stringify({
    rwikiPath: v.rwikiPath,
    executorMode: v.executorMode,
    profileName: v.profileName,
    syncToRwikiConfig: v.syncToRwikiConfig,
    codexModel: v.codexModel,
    codexReasoningEffort: v.codexReasoningEffort,
    agyAccount: v.agyAccount,
    providerPreset: v.providerPreset,
    protocol: v.protocol,
    baseUrl: v.baseUrl,
    model: v.model,
    apiKeyEnv: v.apiKeyEnv,
    reasoningEffort: v.reasoningEffort,
    agentPreset: v.agentPreset,
    agentModel: v.agentModel,
    agentProfile: v.agentProfile,
    agentReasoningEffort: v.agentReasoningEffort,
    concurrency: v.concurrency,
    contextTokens: v.contextTokens,
    maxReadLines: v.maxReadLines,
    maxToolBytes: v.maxToolBytes,
    maxOutputTokens: v.maxOutputTokens,
    maxRequests: v.maxRequests,
    maxTokens: v.maxTokens,
    timeoutSeconds: v.timeoutSeconds,
  });
}

export async function applySettingsUpdate(
  settingsStore: LocalSettingsStore,
  patch: Partial<RepoWikiSettingsValues>,
  codexHome?: string,
): Promise<RepoWikiSettingsValues> {
  const prev = (await settingsStore.read()).values;
  const next = (await settingsStore.update(patch)).values;

  if (prev.agentCitationEnabled !== next.agentCitationEnabled) {
    await syncAgentCitationBlock(next.agentCitationEnabled, { codexHome });
  }

  if (
    next.syncToRwikiConfig &&
    next.executorMode !== "rwiki-config" &&
    executorFingerprint(prev) !== executorFingerprint(next)
  ) {
    await syncSettingsToRwikiConfig(next).catch(() => undefined);
  }

  return next;
}

export async function listMergedProjects(codexHome?: string): Promise<DiscoveredProject[]> {
  const discovered = await discoverCodexProjects({ codexHome, filterExisting: true });
  const registry = await readWorkspaceRegistry();
  const seen = new Map<string, DiscoveredProject>();

  for (const proj of discovered) {
    seen.set(path.resolve(proj.rootPath), proj);
  }
  for (const custom of registry.customProjects) {
    const normalized = path.resolve(custom.rootPath);
    if (!seen.has(normalized)) {
      seen.set(normalized, {
        id: custom.id,
        name: custom.name,
        rootPath: normalized,
        source: "custom",
      });
    }
  }
  return Array.from(seen.values());
}

export async function startDaemonServer(
  opts: DaemonServerOptions,
): Promise<RunningDaemonServer> {
  const token = opts.token || crypto.randomBytes(32).toString("hex");
  const webDistDir = opts.webDistDir ? path.resolve(opts.webDistDir) : "";
  let actualPort = opts.port ?? 0;

  const server = http.createServer(async (req, res) => {
    try {
      if (!isAllowedHost(req.headers.host, actualPort)) {
        sendJson(res, 403, { error: "Forbidden host" });
        return;
      }
      const urlObj = new URL(req.url || "/", `http://127.0.0.1:${actualPort}`);
      const pathname = urlObj.pathname;
      const method = (req.method || "GET").toUpperCase();

      if (pathname.startsWith("/api/")) {
        const origin = req.headers.origin;
        if (!isAllowedOrigin(origin, actualPort)) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        if (origin) {
          res.setHeader("Access-Control-Allow-Origin", origin);
          res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
          res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, OPTIONS");
        }
        if (method === "OPTIONS") {
          res.writeHead(204);
          res.end();
          return;
        }

        const authHeader = req.headers.authorization || "";
        const providedToken = authHeader.startsWith("Bearer ")
          ? authHeader.slice("Bearer ".length).trim()
          : "";
        if (!providedToken || !safeEqualToken(providedToken, token)) {
          sendJson(res, 401, { error: "Unauthorized" });
          return;
        }

        if (pathname === "/api/health" && method === "GET") {
          sendJson(res, 200, {
            ok: true,
            pid: process.pid,
            port: actualPort,
            cdp: opts.getCdpStatus?.() ?? { attached: false, mode: null, targetTitle: null },
          });
          return;
        }

        if (pathname === "/api/heartbeat" && method === "POST") {
          opts.onHeartbeat?.();
          sendJson(res, 200, { ok: true });
          return;
        }

        if (pathname === "/api/projects" && method === "GET") {
          const projects = await listMergedProjects(opts.codexHome);
          sendJson(res, 200, { projects });
          return;
        }

        if (pathname === "/api/settings" && method === "GET") {
          const state = await opts.settingsStore.read();
          sendJson(res, 200, state.values);
          return;
        }

        if (pathname === "/api/settings" && method === "PATCH") {
          const patch = (await readJsonBody(req)) as Partial<RepoWikiSettingsValues>;
          const next = await applySettingsUpdate(opts.settingsStore, patch, opts.codexHome);
          sendJson(res, 200, next);
          return;
        }

        if (pathname.startsWith("/api/rpc/") && method === "POST") {
          const rpcName = decodeURIComponent(pathname.slice("/api/rpc/".length));
          const body = await readJsonBody(req);
          try {
            const output = await opts.dispatcher.dispatch(rpcName, body);
            sendJson(res, 200, output);
          } catch (err) {
            if (err instanceof RpcNotFoundError) {
              sendJson(res, 404, { error: err.message });
              return;
            }
            if (err instanceof RpcValidationError) {
              sendJson(res, 400, { error: err.message });
              return;
            }
            sendJson(res, 500, {
              error: err instanceof Error ? err.message : String(err),
            });
          }
          return;
        }

        sendJson(res, 404, { error: "Not found" });
        return;
      }

      // Static Web UI asset serving
      if (!webDistDir) {
        sendJson(res, 404, { error: "Web UI bundle not configured" });
        return;
      }

      const relPath = pathname === "/" ? "index.html" : pathname.replace(/^\/+/, "");
      const targetPath = path.resolve(webDistDir, relPath);
      const relCheck = path.relative(webDistDir, targetPath);
      if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
        sendJson(res, 403, { error: "Forbidden path" });
        return;
      }

      let fileToServe = targetPath;
      try {
        const stat = await fs.stat(fileToServe);
        if (stat.isDirectory()) {
          fileToServe = path.join(webDistDir, "index.html");
        }
      } catch {
        fileToServe = path.join(webDistDir, "index.html");
      }

      try {
        const data = await fs.readFile(fileToServe);
        const ext = path.extname(fileToServe).toLowerCase();
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cache-Control": ext === ".html" ? "no-store" : "public, max-age=3600",
        });
        res.end(data);
      } catch {
        sendJson(res, 404, { error: "Asset not found" });
      }
    } catch (err) {
      sendJson(res, 500, {
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(opts.port ?? 0, "127.0.0.1", () => {
      server.off("error", reject);
      const addr = server.address() as AddressInfo;
      actualPort = addr.port;
      resolve();
    });
  });

  return {
    port: actualPort,
    token,
    url: `http://127.0.0.1:${actualPort}`,
    close(): Promise<void> {
      return new Promise((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
