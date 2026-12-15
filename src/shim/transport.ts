import type {
  DiscoveredProject,
  HostTransport,
  RpcCallInput,
  RpcDefinition,
  RpcOutput,
} from "../shared/protocol";
import type { RepoWikiSettingsValues } from "../shared/settings";

export interface HttpTransportOptions {
  baseUrl: string;
  token: string;
  fetchFn?: typeof fetch;
  initialActiveProjectPath?: string | null;
}

export class HttpTransport implements HostTransport {
  private readonly baseUrl: string;
  private readonly token: string;
  private readonly fetchFn: typeof fetch;
  private activeProjectPath: string | null;
  private readonly projectListeners = new Set<(rootPath: string | null) => void>();
  private readonly themeListeners = new Set<
    (mode: "light" | "dark", vars: Record<string, string>) => void
  >();

  constructor(opts: HttpTransportOptions) {
    this.baseUrl = opts.baseUrl.replace(/\/+$/, "");
    this.token = opts.token;
    this.fetchFn = opts.fetchFn ?? globalThis.fetch.bind(globalThis);
    this.activeProjectPath = opts.initialActiveProjectPath ?? null;
  }

  private headers(): Record<string, string> {
    return {
      Authorization: `Bearer ${this.token}`,
      "Content-Type": "application/json",
    };
  }

  async callRpc<T extends RpcDefinition>(
    rpc: T,
    input: RpcCallInput<T>,
  ): Promise<RpcOutput<T>> {
    return (await this.callRpcByName(rpc.name, input)) as RpcOutput<T>;
  }

  async callRpcByName(name: string, input: unknown): Promise<unknown> {
    const res = await this.fetchFn(
      `${this.baseUrl}/api/rpc/${encodeURIComponent(name)}`,
      {
        method: "POST",
        headers: this.headers(),
        body: JSON.stringify(input ?? {}),
      },
    );
    const json = (await res.json().catch(() => ({}))) as { error?: string };
    if (!res.ok) {
      throw new Error(json.error || `RPC ${name} failed (${res.status})`);
    }
    return json;
  }

  async getSettings(): Promise<RepoWikiSettingsValues> {
    const res = await this.fetchFn(`${this.baseUrl}/api/settings`, {
      method: "GET",
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Failed to load settings (${res.status})`);
    }
    return (await res.json()) as RepoWikiSettingsValues;
  }

  async updateSettings(
    patch: Partial<RepoWikiSettingsValues>,
  ): Promise<RepoWikiSettingsValues> {
    const res = await this.fetchFn(`${this.baseUrl}/api/settings`, {
      method: "PATCH",
      headers: this.headers(),
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      const err = (await res.json().catch(() => ({}))) as { error?: string };
      throw new Error(err.error || `Failed to save settings (${res.status})`);
    }
    return (await res.json()) as RepoWikiSettingsValues;
  }

  async listProjects(): Promise<DiscoveredProject[]> {
    const res = await this.fetchFn(`${this.baseUrl}/api/projects`, {
      method: "GET",
      headers: this.headers(),
    });
    if (!res.ok) {
      throw new Error(`Failed to list projects (${res.status})`);
    }
    const json = (await res.json()) as { projects?: DiscoveredProject[] };
    return Array.isArray(json.projects) ? json.projects : [];
  }

  async sendHeartbeat(): Promise<void> {
    await this.fetchFn(`${this.baseUrl}/api/heartbeat`, {
      method: "POST",
      headers: this.headers(),
    }).catch(() => undefined);
  }

  getActiveProjectPath(): string | null {
    return this.activeProjectPath;
  }

  emitActiveProject(rootPath: string | null): void {
    this.activeProjectPath = rootPath;
    for (const cb of this.projectListeners) cb(rootPath);
  }

  emitTheme(mode: "light" | "dark", vars: Record<string, string> = {}): void {
    for (const cb of this.themeListeners) cb(mode, vars);
  }

  onActiveProjectChange(cb: (rootPath: string | null) => void): () => void {
    this.projectListeners.add(cb);
    return () => this.projectListeners.delete(cb);
  }

  onThemeChange(
    cb: (mode: "light" | "dark", vars: Record<string, string>) => void,
  ): () => void {
    this.themeListeners.add(cb);
    return () => this.themeListeners.delete(cb);
  }
}

export interface BindingResponseEnvelope {
  ok: boolean;
  data?: unknown;
  error?: string;
}

export class CdpBindingTransport implements HostTransport {
  private seq = 0;
  private readonly pending = new Map<
    string,
    {
      resolve: (value: unknown) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private activeProjectPath: string | null = null;
  private readonly projectListeners = new Set<(rootPath: string | null) => void>();
  private readonly themeListeners = new Set<
    (mode: "light" | "dark", vars: Record<string, string>) => void
  >();

  constructor(
    private readonly sendBinding: (payloadJson: string) => void,
    private readonly timeoutMs = 60_000,
  ) {}

  private request(payload: Record<string, unknown>): Promise<unknown> {
    const id = `rwiki_${++this.seq}_${Date.now()}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP binding request timed out (${id})`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.sendBinding(JSON.stringify({ ...payload, id }));
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  deliver(id: string, envelope: BindingResponseEnvelope): void {
    const entry = this.pending.get(id);
    if (!entry) return;
    clearTimeout(entry.timer);
    this.pending.delete(id);
    if (envelope.ok) {
      entry.resolve(envelope.data);
    } else {
      entry.reject(new Error(envelope.error || "CDP binding request failed"));
    }
  }

  async callRpc<T extends RpcDefinition>(
    rpc: T,
    input: RpcCallInput<T>,
  ): Promise<RpcOutput<T>> {
    return (await this.callRpcByName(rpc.name, input)) as RpcOutput<T>;
  }

  callRpcByName(name: string, input: unknown): Promise<unknown> {
    return this.request({ kind: "rpc", name, input: input ?? {} });
  }

  async getSettings(): Promise<RepoWikiSettingsValues> {
    return (await this.request({ kind: "settings.get" })) as RepoWikiSettingsValues;
  }

  async updateSettings(
    patch: Partial<RepoWikiSettingsValues>,
  ): Promise<RepoWikiSettingsValues> {
    return (await this.request({
      kind: "settings.patch",
      patch,
    })) as RepoWikiSettingsValues;
  }

  async listProjects(): Promise<DiscoveredProject[]> {
    const res = (await this.request({ kind: "projects.list" })) as {
      projects?: DiscoveredProject[];
    };
    return Array.isArray(res?.projects) ? res.projects : [];
  }

  getActiveProjectPath(): string | null {
    return this.activeProjectPath;
  }

  emitActiveProject(rootPath: string | null): void {
    this.activeProjectPath = rootPath;
    for (const cb of this.projectListeners) cb(rootPath);
  }

  emitTheme(mode: "light" | "dark", vars: Record<string, string> = {}): void {
    for (const cb of this.themeListeners) cb(mode, vars);
  }

  onActiveProjectChange(cb: (rootPath: string | null) => void): () => void {
    this.projectListeners.add(cb);
    return () => this.projectListeners.delete(cb);
  }

  onThemeChange(
    cb: (mode: "light" | "dark", vars: Record<string, string>) => void,
  ): () => void {
    this.themeListeners.add(cb);
    return () => this.themeListeners.delete(cb);
  }
}

export interface McpToolCallResultLike {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
  content?: Array<{ type: string; text?: string }>;
}

export interface McpAppInvoker {
  callServerTool(params: {
    name: string;
    arguments?: Record<string, unknown>;
  }): Promise<McpToolCallResultLike>;
}

function extractMcpToolPayload(result: McpToolCallResultLike, toolName: string): unknown {
  const firstText = result.content?.find((block) => block.type === "text" && typeof block.text === "string")?.text;
  if (result.isError) {
    throw new Error(firstText || `MCP tool "${toolName}" failed`);
  }
  if (result.structuredContent !== undefined) {
    return result.structuredContent;
  }
  if (firstText) {
    try {
      return JSON.parse(firstText) as unknown;
    } catch {
      return { text: firstText };
    }
  }
  return {};
}

export class McpAppTransport implements HostTransport {
  private activeProjectPath: string | null = null;
  private readonly projectListeners = new Set<(rootPath: string | null) => void>();
  private readonly themeListeners = new Set<
    (mode: "light" | "dark", vars: Record<string, string>) => void
  >();

  constructor(
    private readonly invoker: McpAppInvoker,
    private readonly readyPromise: Promise<void> = Promise.resolve(),
  ) {}

  private async invoke(toolName: string, args: Record<string, unknown>): Promise<unknown> {
    await this.readyPromise;
    const result = await this.invoker.callServerTool({
      name: toolName,
      arguments: args,
    });
    return extractMcpToolPayload(result, toolName);
  }

  async callRpc<T extends RpcDefinition>(
    rpc: T,
    input: RpcCallInput<T>,
  ): Promise<RpcOutput<T>> {
    return (await this.callRpcByName(rpc.name, input)) as RpcOutput<T>;
  }

  async callRpcByName(name: string, input: unknown): Promise<unknown> {
    const payload = (await this.invoke("repowiki.rpc", {
      name,
      input: (input ?? {}) as Record<string, unknown>,
    })) as { data?: unknown };
    return payload && typeof payload === "object" && "data" in payload
      ? payload.data
      : payload;
  }

  async getSettings(): Promise<RepoWikiSettingsValues> {
    const payload = (await this.invoke("repowiki.getSettings", {})) as {
      settings?: RepoWikiSettingsValues;
    };
    return (payload?.settings ?? payload) as RepoWikiSettingsValues;
  }

  async updateSettings(
    patch: Partial<RepoWikiSettingsValues>,
  ): Promise<RepoWikiSettingsValues> {
    const payload = (await this.invoke("repowiki.updateSettings", {
      patch: patch as Record<string, unknown>,
    })) as { settings?: RepoWikiSettingsValues };
    return (payload?.settings ?? payload) as RepoWikiSettingsValues;
  }

  async listProjects(): Promise<DiscoveredProject[]> {
    const payload = (await this.invoke("repowiki.listProjects", {})) as {
      projects?: DiscoveredProject[];
    };
    return Array.isArray(payload?.projects) ? payload.projects : [];
  }

  getActiveProjectPath(): string | null {
    return this.activeProjectPath;
  }

  emitActiveProject(rootPath: string | null): void {
    this.activeProjectPath = rootPath;
    for (const cb of this.projectListeners) cb(rootPath);
  }

  emitTheme(mode: "light" | "dark", vars: Record<string, string> = {}): void {
    for (const cb of this.themeListeners) cb(mode, vars);
  }

  onActiveProjectChange(cb: (rootPath: string | null) => void): () => void {
    this.projectListeners.add(cb);
    return () => this.projectListeners.delete(cb);
  }

  onThemeChange(
    cb: (mode: "light" | "dark", vars: Record<string, string>) => void,
  ): () => void {
    this.themeListeners.add(cb);
    return () => this.themeListeners.delete(cb);
  }
}

export interface ProjectHintCandidate {
  rootPath: string;
  name?: string;
  displayName?: string;
}

/**
 * Safely resolves an active-project hint from Codex's DOM against discovered projects.
 * Returns null if unmatched so RepoWiki opens the Wiki Lobby instead of an invalid path.
 */
export function resolveActiveProjectHint(
  hint: string | null | undefined,
  projects: readonly ProjectHintCandidate[],
): string | null {
  const trimmed = (hint ?? "").trim();
  if (!trimmed || projects.length === 0) return null;

  const normalize = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
  const normHint = normalize(trimmed);

  // 1. Exact path match
  const exact = projects.find((p) => normalize(p.rootPath) === normHint);
  if (exact) return exact.rootPath;

  // 2. Unique case-insensitive project name or basename match
  const lowerHint = trimmed.toLowerCase();
  const byName = projects.filter((p) => {
    const base = normalize(p.rootPath).split("/").pop()?.toLowerCase() ?? "";
    const name = (p.name ?? "").trim().toLowerCase();
    const displayName = (p.displayName ?? "").trim().toLowerCase();
    return base === lowerHint || name === lowerHint || displayName === lowerHint;
  });
  if (byName.length === 1) {
    return byName[0]!.rootPath;
  }

  return null;
}
