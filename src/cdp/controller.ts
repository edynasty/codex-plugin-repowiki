import type { DiscoveredProject } from "../shared/protocol";
import type { RepoWikiSettingsValues } from "../shared/settings";
import type { LocalSettingsStore } from "../core/settings-store";
import type { RpcDispatcher } from "../daemon/rpc-dispatcher";
import { CdpClient } from "./client";
import { probeCspMode, type ResolvedInjectMode } from "./csp-probe";
import { TargetWatcher, type CdpTargetInfo } from "./target-watcher";
import { buildShellScript } from "../injector/shell";

export type InjectModePreference = "auto" | "iframe" | "shadow" | "browser";

export interface CdpControllerOptions {
  cdpPort: number;
  daemonOrigin: string;
  daemonToken: string;
  injectMode: InjectModePreference;
  dispatcher: RpcDispatcher;
  settingsStore: LocalSettingsStore;
  listProjects: () => Promise<DiscoveredProject[]>;
  shadowBundleSource: string;
  pollIntervalMs?: number;
  onFallbackRequired?: (reason: string) => void;
  onTargetLost?: () => void;
  onAttached?: (info: { mode: ResolvedInjectMode; targetTitle: string }) => void;
  onSettingsUpdated?: (
    prev: RepoWikiSettingsValues,
    next: RepoWikiSettingsValues,
  ) => Promise<void> | void;
}

export interface CdpControllerStatus {
  attached: boolean;
  mode: ResolvedInjectMode | null;
  targetTitle: string | null;
  everAttached: boolean;
}

const BINDING_NAME = "__codexRepoWikiCall";

export class CdpController {
  private watcher: TargetWatcher | null = null;
  private client: CdpClient | null = null;
  private attached = false;
  private everAttached = false;
  private mode: ResolvedInjectMode | null = null;
  private targetTitle: string | null = null;
  private fallbackNotified = false;

  constructor(private readonly opts: CdpControllerOptions) {}

  getStatus(): CdpControllerStatus {
    return {
      attached: this.attached,
      mode: this.mode,
      targetTitle: this.targetTitle,
      everAttached: this.everAttached,
    };
  }

  async start(): Promise<void> {
    this.watcher = new TargetWatcher({
      cdpPort: this.opts.cdpPort,
      pollIntervalMs: this.opts.pollIntervalMs ?? 1500,
      onTargetAvailable: async (target) => {
        await this.attachToTarget(target);
      },
      onTargetLost: () => {
        this.attached = false;
        this.targetTitle = null;
        if (this.client) {
          void this.client.close();
          this.client = null;
        }
        this.opts.onTargetLost?.();
      },
    });
    this.watcher.start();
  }

  async stop(): Promise<void> {
    this.watcher?.stop();
    this.watcher = null;
    this.attached = false;
    this.targetTitle = null;
    if (this.client) {
      await this.client
        .send("Runtime.evaluate", {
          expression:
            "typeof window.__codexRepoWikiShellTeardown === 'function' && window.__codexRepoWikiShellTeardown()",
        })
        .catch(() => undefined);
      await this.client.close();
      this.client = null;
    }
  }

  private async attachToTarget(target: CdpTargetInfo): Promise<void> {
    if (!target.webSocketDebuggerUrl) return;
    if (this.client) {
      await this.client.close();
      this.client = null;
    }

    const client = new CdpClient();
    await client.connect(target.webSocketDebuggerUrl);
    this.client = client;

    try {
      client.onClose(() => {
        if (this.client === client) {
          this.attached = false;
          this.targetTitle = null;
          this.watcher?.notifyDisconnected();
        }
      });

      await client.send("Page.enable");
      await client.send("Runtime.enable");

      const resolvedMode = await this.resolveMode(client);
      this.mode = resolvedMode.mode;

      if (resolvedMode.mode === "browser-fallback") {
        this.attached = false;
        this.targetTitle = target.title ?? null;
        this.client = null;
        await client.close().catch(() => undefined);
        if (!this.fallbackNotified) {
          this.fallbackNotified = true;
          this.opts.onFallbackRequired?.(resolvedMode.reason);
        }
        return;
      }

      const shellScript = buildShellScript({
        mode: resolvedMode.mode,
        daemonOrigin: this.opts.daemonOrigin,
        daemonToken: this.opts.daemonToken,
      });

      if (resolvedMode.mode === "shadow-binding") {
        await client.send("Runtime.addBinding", { name: BINDING_NAME });
        client.on("Runtime.bindingCalled", (params) => {
          if (params.name !== BINDING_NAME) return;
          const payload = String(params.payload ?? "");
          void this.handleBindingPayload(client, payload);
        });

        const combinedScript = `${this.opts.shadowBundleSource}\n${shellScript}`;
        // Defer execution on new documents until DOMContentLoaded so document.head &
        // document.body exist before react-native-web StyleSheet initializes.
        const deferredOnNewDoc = `
          (function() {
            const run = () => { ${combinedScript} };
            if (document.readyState === 'loading') {
              document.addEventListener('DOMContentLoaded', run, { once: true });
            } else {
              run();
            }
          })();
        `;
        await client.send("Page.addScriptToEvaluateOnNewDocument", {
          source: deferredOnNewDoc,
        });
        await client.send("Runtime.evaluate", {
          expression: combinedScript,
        });
      } else {
        await client.send("Page.addScriptToEvaluateOnNewDocument", {
          source: shellScript,
        });
        await client.send("Runtime.evaluate", {
          expression: shellScript,
        });
      }

      this.attached = true;
      this.everAttached = true;
      this.targetTitle = target.title ?? "Codex";
      this.opts.onAttached?.({
        mode: resolvedMode.mode,
        targetTitle: this.targetTitle,
      });
    } catch (err) {
      if (this.client === client) {
        this.client = null;
      }
      await client.close().catch(() => undefined);
      throw err;
    }
  }

  private async resolveMode(
    client: CdpClient,
  ): Promise<{ mode: ResolvedInjectMode; reason: string }> {
    if (this.opts.injectMode === "browser") {
      return { mode: "browser-fallback", reason: "Requested browser mode" };
    }
    if (this.opts.injectMode === "iframe") {
      return { mode: "iframe", reason: "Requested iframe mode" };
    }
    if (this.opts.injectMode === "shadow") {
      return { mode: "shadow-binding", reason: "Requested shadow mode" };
    }
    return probeCspMode(client, this.opts.daemonOrigin);
  }

  private async handleBindingPayload(
    client: CdpClient,
    rawPayload: string,
  ): Promise<void> {
    let msg: {
      id?: string;
      kind?: string;
      name?: string;
      input?: unknown;
      patch?: Partial<RepoWikiSettingsValues>;
    };
    try {
      msg = JSON.parse(rawPayload);
    } catch {
      return;
    }

    const id = typeof msg.id === "string" ? msg.id : "";
    if (!id) return;

    let envelope: { ok: boolean; data?: unknown; error?: string };
    try {
      if (msg.kind === "rpc") {
        const rpcName = String(msg.name ?? "");
        const data = await this.opts.dispatcher.dispatch(rpcName, msg.input ?? {});
        envelope = { ok: true, data };
      } else if (msg.kind === "settings.get") {
        const state = await this.opts.settingsStore.read();
        envelope = { ok: true, data: state.values };
      } else if (msg.kind === "settings.patch") {
        const prev = (await this.opts.settingsStore.read()).values;
        const next = (await this.opts.settingsStore.update(msg.patch ?? {})).values;
        await this.opts.onSettingsUpdated?.(prev, next);
        envelope = { ok: true, data: next };
      } else if (msg.kind === "projects.list") {
        const projects = await this.opts.listProjects();
        envelope = { ok: true, data: { projects } };
      } else {
        envelope = { ok: false, error: `Unknown binding kind: ${String(msg.kind)}` };
      }
    } catch (err) {
      envelope = {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }

    const deliveryExpr = `window.__codexRepoWikiDeliver && window.__codexRepoWikiDeliver(${JSON.stringify(id)}, ${JSON.stringify(envelope)})`;
    await client
      .send("Runtime.evaluate", {
        expression: deliveryExpr,
      })
      .catch(() => undefined);
  }
}
