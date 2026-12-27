import {
  ResourceTemplate,
  type Icon,
  type McpServer,
} from "@modelcontextprotocol/server";
import {
  createMentions,
  createSettings,
  type OpenAIUiResourceMetadata,
  type OpenAIUiToolMetadata,
} from "@openai/mcp-extensions/server";
import { z } from "zod";
import { applySettingsUpdate, listMergedProjects } from "../daemon/server";
import type { RpcDispatcher } from "../daemon/rpc-dispatcher";
import type { LocalSettingsStore } from "../core/settings-store";
import type { RepoWikiSettingsValues } from "../shared/settings";

export const REPOWIKI_GLOBAL_UI_URI = "ui://repowiki/global-v1";
export const REPOWIKI_THREAD_UI_URI = "ui://repowiki/thread-v1";
export const REPOWIKI_SETTINGS_UI_URI = "ui://repowiki/settings-v1";

export interface RegisterRepoWikiServerOptions {
  server: Pick<McpServer, "registerTool" | "registerResource" | "server">;
  settingsStore: LocalSettingsStore;
  dispatcher: RpcDispatcher;
  html: string;
  icons: Icon[];
  toolIcons?: Icon[];
  codexHome?: string;
  title?: string;
}

function jsonToolResult(data: Record<string, unknown>) {
  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(data),
      },
    ],
    structuredContent: data,
  };
}

function errorToolResult(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  return {
    isError: true,
    content: [
      {
        type: "text" as const,
        text: message,
      },
    ],
  };
}

function encodeRootSegment(rootPath: string): string {
  return Buffer.from(rootPath, "utf8").toString("base64url");
}

function decodeRootSegment(encoded: string): string {
  return Buffer.from(encoded, "base64url").toString("utf8");
}

const READONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: false,
} as const;

const READONLY_OPEN_WORLD_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  openWorldHint: true,
} as const;

const LOCAL_WRITE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  openWorldHint: false,
} as const;

const RPC_BRIDGE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: true,
  openWorldHint: true,
} as const;

export function registerRepoWikiServer(opts: RegisterRepoWikiServerOptions): void {
  const {
    server,
    settingsStore,
    dispatcher,
    html,
    icons,
    toolIcons = icons,
    codexHome,
    title = "RepoWiki",
  } = opts;

  const uiMeta = (
    entrypoints: OpenAIUiToolMetadata["entrypoints"],
    resourceUri: string,
    appOnly = false,
  ) => ({
    ui: appOnly
      ? { resourceUri, visibility: ["app"] as const }
      : { resourceUri },
    "openai/ui": { entrypoints } satisfies OpenAIUiToolMetadata,
    "openai/iconStyle": "monochrome",
  });

  // 1. Primary Global Sidebar Entrypoint (opens RepoWiki fullscreen from Codex/ChatGPT sidebar)
  server.registerTool(
    "repowiki.browse",
    {
      title,
      description: "Open the RepoWiki knowledge base browser across your Codex projects.",
      inputSchema: z.object({}),
      icons: toolIcons,
      annotations: READONLY_ANNOTATIONS,
      _meta: uiMeta([{ type: "global" }], REPOWIKI_GLOBAL_UI_URI, true),
    },
    async () => {
      const projects = await listMergedProjects(codexHome).catch(() => []);
      return jsonToolResult({
        surface: "global",
        projectCount: projects.length,
      });
    },
  );

  // 2. Thread Side-Panel Entrypoint (opens RepoWiki beside an active conversation)
  server.registerTool(
    "repowiki.panel",
    {
      title: `${title} Panel`,
      description: "Open RepoWiki in a side panel beside the current conversation.",
      inputSchema: z.object({}),
      icons: toolIcons,
      annotations: READONLY_ANNOTATIONS,
      _meta: uiMeta([{ type: "thread" }], REPOWIKI_THREAD_UI_URI, false),
    },
    async () => {
      const projects = await listMergedProjects(codexHome).catch(() => []);
      return jsonToolResult({
        surface: "thread",
        projectCount: projects.length,
      });
    },
  );

  // 2b. rwiki CLI Setup / Upgrade Entrypoint (launched directly from Codex Plugin Settings)
  server.registerTool(
    "repowiki.setup",
    {
      title: "rwiki CLI Check / Install / Upgrade",
      description:
        "Inspect installed rwiki CLI version, check GitHub Releases for updates, and install or upgrade rwiki.",
      inputSchema: z.object({}),
      icons: toolIcons,
      annotations: READONLY_OPEN_WORLD_ANNOTATIONS,
      _meta: {
        ui: { resourceUri: REPOWIKI_SETTINGS_UI_URI, visibility: ["app"] as const },
        "openai/iconStyle": "monochrome",
      },
    },
    async () => {
      try {
        const status = (await dispatcher.dispatch("repowiki.rwiki-status", {
          forceCheck: true,
        })) as Record<string, unknown>;
        return jsonToolResult({ surface: "settings", rwiki: status });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    "repowiki.rwikiStatus",
    {
      title: "rwiki CLI Status",
      description:
        "Check whether rwiki CLI is installed, report its version and path, and check GitHub Releases for available upgrades.",
      inputSchema: z.object({
        forceCheck: z.boolean().optional(),
      }),
      annotations: READONLY_OPEN_WORLD_ANNOTATIONS,
    },
    async ({ forceCheck }) => {
      try {
        const status = (await dispatcher.dispatch("repowiki.rwiki-status", {
          ...(forceCheck ? { forceCheck: true } : {}),
        })) as Record<string, unknown>;
        return jsonToolResult({ rwiki: status });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  // 3. App-only Bridge Tools (used by the React MCP App over postMessage JSON-RPC)
  server.registerTool(
    "repowiki.rpc",
    {
      title: "RepoWiki RPC Bridge",
      description: "Execute an internal RepoWiki RPC method from the RepoWiki UI.",
      inputSchema: z.object({
        name: z.string().min(1),
        input: z.record(z.string(), z.unknown()).optional(),
      }),
      annotations: RPC_BRIDGE_ANNOTATIONS,
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ name, input }) => {
      try {
        const data = await dispatcher.dispatch(name, input ?? {});
        return jsonToolResult({ data });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    "repowiki.getSettings",
    {
      title: "Get RepoWiki Settings",
      description: "Load persisted RepoWiki plugin settings.",
      inputSchema: z.object({}),
      annotations: READONLY_ANNOTATIONS,
      _meta: { ui: { visibility: ["app"] } },
    },
    async () => {
      try {
        const state = await settingsStore.read();
        return jsonToolResult({ settings: state.values });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    "repowiki.updateSettings",
    {
      title: "Update RepoWiki Settings",
      description: "Save updated RepoWiki plugin settings.",
      inputSchema: z.object({
        patch: z.record(z.string(), z.unknown()),
      }),
      annotations: LOCAL_WRITE_ANNOTATIONS,
      _meta: { ui: { visibility: ["app"] } },
    },
    async ({ patch }) => {
      try {
        const next = await applySettingsUpdate(
          settingsStore,
          patch as Partial<RepoWikiSettingsValues>,
          codexHome,
        );
        return jsonToolResult({ settings: next });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    "repowiki.listProjects",
    {
      title: "List RepoWiki Projects",
      description: "List Codex projects and custom local repositories known to RepoWiki.",
      inputSchema: z.object({}),
      annotations: READONLY_ANNOTATIONS,
      _meta: { ui: { visibility: ["app"] } },
    },
    async () => {
      try {
        const projects = await listMergedProjects(codexHome);
        return jsonToolResult({ projects });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  // 4. Model-callable Knowledge Tools (usable directly by Codex in conversations)
  server.registerTool(
    "repowiki.overview",
    {
      title: "RepoWiki Overview",
      description: "Inspect the RepoWiki knowledge catalog and status for a local repository.",
      inputSchema: z.object({
        rootPath: z.string().min(1),
        language: z.string().optional(),
      }),
      annotations: READONLY_ANNOTATIONS,
    },
    async ({ rootPath, language }) => {
      try {
        const data = await dispatcher.dispatch("repowiki.overview", {
          rootPath,
          ...(language ? { language } : {}),
        });
        return jsonToolResult({ overview: data });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    "repowiki.search",
    {
      title: "Search RepoWiki",
      description: "Search generated RepoWiki knowledge entries in a local repository.",
      inputSchema: z.object({
        rootPath: z.string().min(1),
        query: z.string().min(1),
        limit: z.number().int().min(1).max(50).optional(),
        language: z.string().optional(),
      }),
      annotations: READONLY_ANNOTATIONS,
    },
    async ({ rootPath, query, limit, language }) => {
      try {
        const data = (await dispatcher.dispatch("repowiki.search", {
          rootPath,
          query,
          ...(language ? { language } : {}),
        })) as { query: string; hits: unknown[] };
        const results =
          limit && Array.isArray(data?.hits)
            ? { ...data, hits: data.hits.slice(0, limit) }
            : data;
        return jsonToolResult({ results });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  server.registerTool(
    "repowiki.read",
    {
      title: "Read RepoWiki Entry",
      description: "Read a specific RepoWiki knowledge entry and its source citations.",
      inputSchema: z.object({
        rootPath: z.string().min(1),
        entryId: z.string().min(1),
        language: z.string().optional(),
      }),
      annotations: READONLY_ANNOTATIONS,
    },
    async ({ rootPath, entryId, language }) => {
      try {
        const data = await dispatcher.dispatch("repowiki.read", {
          rootPath,
          entryId,
          ...(language ? { language } : {}),
        });
        return jsonToolResult({ entry: data });
      } catch (err) {
        return errorToolResult(err);
      }
    },
  );

  // 5. Native ChatGPT/Codex Plugin Settings integration
  try {
    const settingsExt = createSettings(server as McpServer);
    settingsExt.register({
      fields: {
        rwikiPath: {
          schema: z.string(),
          title: "rwiki CLI Path",
          description:
            "Leave blank to auto-detect rwiki from PATH, ~/.local/bin, or ~/go/bin.",
        },
        concurrency: {
          schema: z.number().int().min(1).max(16),
          title: "Concurrency",
          description: "Parallel generation workers (1-16).",
        },
        agentCitationEnabled: {
          schema: z.boolean(),
          title: "Manage ~/.codex/AGENTS.md citation block",
          description:
            "Opt-in: inject RepoWiki lookup instructions into ~/.codex/AGENTS.md.",
        },
      },
      layout: [
        {
          kind: "group",
          title: "rwiki CLI",
          items: [
            { kind: "property", property: "rwikiPath" },
            {
              kind: "tool",
              tool: "repowiki.setup",
              title: "rwiki CLI Check / Install / Upgrade",
              description:
                "Auto-detect installed rwiki CLI, check GitHub Releases for updates, and install or upgrade with SHA-256 verification.",
            },
          ],
        },
        {
          kind: "group",
          title: "Runtime",
          items: [
            { kind: "property", property: "concurrency" },
            { kind: "property", property: "agentCitationEnabled" },
          ],
        },
        {
          kind: "group",
          title: "Workspace",
          items: [
            {
              kind: "tool",
              tool: "repowiki.browse",
              title: "Open RepoWiki",
              description: "Launch the RepoWiki knowledge base browser.",
            },
          ],
        },
      ],
      read: async () => {
        const { values } = await settingsStore.read();
        return {
          rwikiPath: values.rwikiPath,
          concurrency: values.concurrency,
          agentCitationEnabled: values.agentCitationEnabled,
        };
      },
      update: async (set) => {
        const next = await applySettingsUpdate(
          settingsStore,
          set as Partial<RepoWikiSettingsValues>,
          codexHome,
        );
        return {
          rwikiPath: next.rwikiPath,
          concurrency: next.concurrency,
          agentCitationEnabled: next.agentCitationEnabled,
        };
      },
    });
  } catch {
    // Allow graceful fallback if a lightweight test harness omits lower-level server hooks.
  }

  // 6. Resource Template & Composer @ Mentions for Wiki entries
  const entryUriTemplate = "mcp://repowiki/entry/{encodedRoot}/{entryId}";
  server.registerResource(
    "repowiki-entry",
    new ResourceTemplate(entryUriTemplate, { list: undefined }),
    { title: "RepoWiki Knowledge Entry", mimeType: "text/markdown" },
    async (uri, vars) => {
      const encodedRoot = typeof vars.encodedRoot === "string" ? vars.encodedRoot : "";
      const rawEntryId = typeof vars.entryId === "string" ? vars.entryId : "";
      const rootPath = decodeRootSegment(encodedRoot);
      const entryId = decodeURIComponent(rawEntryId);
      const res = (await dispatcher.dispatch("repowiki.read", {
        rootPath,
        entryId,
      })) as {
        id?: string;
        title?: string;
        content?: string;
        summary?: string;
      };
      if (!res || (!res.content && !res.summary && !res.title)) {
        throw new Error(`Could not read RepoWiki entry ${entryId}`);
      }
      const markdown = res.content || res.summary || `# ${res.title || entryId}`;
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: "text/markdown",
            text: markdown,
          },
        ],
      };
    },
  );

  try {
    createMentions(server as McpServer).setHandler(
      async ({ query }) => {
        const q = query.trim().toLowerCase();
        const [projects, registry] = await Promise.all([
          listMergedProjects(codexHome).catch(() => []),
          dispatcher
            .dispatch("repowiki.registry-get", {})
            .catch(() => ({ ignoredWorkspaces: [] })) as Promise<{
            ignoredWorkspaces?: string[];
          }>,
        ]);
        const ignored = new Set(registry?.ignoredWorkspaces ?? []);
        const items: Array<{
          type: "resource_link";
          uri: string;
          name: string;
          title: string;
          description?: string;
          mimeType: string;
        }> = [];

        for (const project of projects.filter((p) => !ignored.has(p.rootPath)).slice(0, 12)) {
          const overview = (await dispatcher
            .dispatch("repowiki.overview", { rootPath: project.rootPath })
            .catch(() => null)) as {
            initialized?: boolean;
            intro?: Array<{ id: string; title: string; summary?: string }>;
            catalog?: Array<{
              kind: string;
              entries?: Array<{ id: string; title: string; summary?: string }>;
            }>;
          } | null;
          if (!overview?.initialized) continue;
          const seenIds = new Set<string>();
          const allEntries = [
            ...(overview.intro ?? []),
            ...(overview.catalog ?? []).flatMap((g) => g.entries ?? []),
          ].filter((entry) => {
            if (!entry?.id || seenIds.has(entry.id)) return false;
            seenIds.add(entry.id);
            return true;
          });
          const encodedRoot = encodeRootSegment(project.rootPath);
          for (const entry of allEntries) {
            const haystack = `${project.name} ${entry.id} ${entry.title} ${entry.summary ?? ""}`.toLowerCase();
            if (q && !haystack.includes(q)) continue;
            items.push({
              type: "resource_link",
              uri: `mcp://repowiki/entry/${encodedRoot}/${encodeURIComponent(entry.id)}`,
              name: `${project.name}/${entry.id}.md`,
              title: `${project.name}: ${entry.title}`,
              description: entry.summary || undefined,
              mimeType: "text/markdown",
            });
            if (items.length >= 25) break;
          }
          if (items.length >= 25) break;
        }

        return { items };
      },
      { searchHint: "wiki pages" },
    );
  } catch {
    // Allow graceful fallback if a lightweight test harness omits lower-level server hooks.
  }

  // 7. MCP App UI Resources (served inside Codex/ChatGPT sandboxed iframe)
  const readUiResource = async (
    uri: URL,
    surface: "global" | "thread" | "settings",
  ) => {
    const meta: OpenAIUiResourceMetadata = {
      preferredDisplayMode: "fullscreen",
      availableDisplayModes: ["fullscreen", "inline"],
    };
    const initialView = surface === "settings" ? "settings" : "wiki";
    return {
      contents: [
        {
          uri: uri.href,
          mimeType: "text/html;profile=mcp-app",
          text: html.replace(
            "<html",
            `<html data-surface="${surface}" data-initial-view="${initialView}"`,
          ),
          _meta: {
            "openai/ui": meta,
            ui: {
              prefersBorder: false,
              csp: {
                connectDomains: [],
                resourceDomains: [],
              },
            },
          },
        },
      ],
    };
  };

  for (const [surface, resourceUri] of [
    ["global", REPOWIKI_GLOBAL_UI_URI],
    ["thread", REPOWIKI_THREAD_UI_URI],
    ["settings", REPOWIKI_SETTINGS_UI_URI],
  ] as const) {
    server.registerResource(
      `repowiki-${surface}`,
      resourceUri,
      { title, mimeType: "text/html;profile=mcp-app" },
      (uri) => readUiResource(uri, surface),
    );
  }
}
