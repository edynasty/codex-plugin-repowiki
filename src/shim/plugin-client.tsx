import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import type {
  DiscoveredProject,
  HostTransport,
  RpcCallInput,
  RpcDefinition,
  RpcOutput,
  SettingsDefinition,
} from "../shared/protocol";
import {
  repowikiSettingsSchema,
  type RepoWikiSettingsValues,
} from "../shared/settings";
import { buildTheme, type PluginTheme } from "./theme";

export interface PluginSurfaceProps {
  theme: PluginTheme;
  layout: { compact: boolean };
  host: { id: string };
}

export interface PluginWorkspacePanelProps extends PluginSurfaceProps {
  workspaceId: string;
}

export interface PluginSidebarItemProps extends PluginSurfaceProps {
  onPress?: () => void;
}

export interface PluginSidebarViewProps extends PluginSurfaceProps {}

export interface PluginOpenScreenInput {
  screenId: string;
  params?: Record<string, string | undefined>;
}

export interface ProjectRef {
  key: string;
  id: string;
  hostId: string;
}

export interface WorkspaceRef {
  key: string;
  id: string;
  hostId: string;
}

export interface HostProjectModel {
  id: string;
  displayName: string;
  name: string;
  rootPath: string;
  source?: string;
}

export interface HostWorkspaceModel {
  id: string;
  name: string;
  title?: string;
  directory: string;
  projectRootPath: string;
  projectDisplayName: string;
}

export interface PluginHostContextValue {
  transport: HostTransport;
  theme: PluginTheme;
  locale: string;
  portalContainer: HTMLElement | ShadowRoot | null;
  projects: HostProjectModel[];
  refreshProjects: () => Promise<void>;
  settings: RepoWikiSettingsValues | null;
  settingsRevision: string;
  saving: boolean;
  saveError: string | null;
  saveSettings: (
    values: RepoWikiSettingsValues,
    revision: string,
  ) => Promise<boolean>;
}

const PluginHostContext = createContext<PluginHostContextValue | null>(null);

export function usePluginHost(): PluginHostContextValue {
  const ctx = useContext(PluginHostContext);
  if (!ctx) {
    throw new Error("PluginHostProvider is missing from React tree");
  }
  return ctx;
}

function detectLocale(): string {
  if (typeof navigator !== "undefined" && navigator.language) {
    return navigator.language;
  }
  return "zh-CN";
}

function toHostProject(p: DiscoveredProject): HostProjectModel {
  return {
    id: p.id,
    displayName: p.name,
    name: p.name,
    rootPath: p.rootPath,
    source: p.source,
  };
}

export interface PluginHostProviderProps {
  transport: HostTransport;
  initialTheme?: PluginTheme;
  locale?: string;
  portalContainer?: HTMLElement | ShadowRoot | null;
  children: React.ReactNode;
}

export function PluginHostProvider({
  transport,
  initialTheme,
  locale,
  portalContainer = null,
  children,
}: PluginHostProviderProps) {
  const [theme, setTheme] = useState<PluginTheme>(
    () => initialTheme ?? buildTheme("dark"),
  );
  const [projects, setProjects] = useState<HostProjectModel[]>([]);
  const [settings, setSettings] = useState<RepoWikiSettingsValues | null>(null);
  const [settingsRevisionNum, setSettingsRevisionNum] = useState(0);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const refreshProjects = useCallback(async () => {
    try {
      const list = await transport.listProjects();
      setProjects(list.map(toHostProject));
    } catch {
      // Keep previous list on transient error
    }
  }, [transport]);

  useEffect(() => {
    void refreshProjects();
    void transport
      .getSettings()
      .then((vals) => {
        setSettings(repowikiSettingsSchema.parse(vals));
        setSettingsRevisionNum((r) => r + 1);
      })
      .catch(() => {
        setSettings(repowikiSettingsSchema.parse({}));
        setSettingsRevisionNum((r) => r + 1);
      });

    const unsubTheme = transport.onThemeChange((mode, vars) => {
      setTheme(buildTheme(mode, vars));
    });
    return () => {
      unsubTheme();
    };
  }, [transport, refreshProjects]);

  const saveSettings = useCallback(
    async (
      values: RepoWikiSettingsValues,
      _revision: string,
    ): Promise<boolean> => {
      try {
        setSaving(true);
        setSaveError(null);
        const saved = await transport.updateSettings(values);
        setSettings(repowikiSettingsSchema.parse(saved));
        setSettingsRevisionNum((r) => r + 1);
        return true;
      } catch (err) {
        setSaveError(err instanceof Error ? err.message : String(err));
        return false;
      } finally {
        setSaving(false);
      }
    },
    [transport],
  );

  const settingsRevision = String(settingsRevisionNum);

  const value = useMemo<PluginHostContextValue>(
    () => ({
      transport,
      theme,
      locale: locale || detectLocale(),
      portalContainer,
      projects,
      refreshProjects,
      settings,
      settingsRevision,
      saving,
      saveError,
      saveSettings,
    }),
    [
      transport,
      theme,
      locale,
      portalContainer,
      projects,
      refreshProjects,
      settings,
      settingsRevision,
      saving,
      saveError,
      saveSettings,
    ],
  );

  return (
    <PluginHostContext.Provider value={value}>
      {children}
    </PluginHostContext.Provider>
  );
}

export function useRpc<T extends RpcDefinition>(
  rpc: T,
): (input: RpcCallInput<T>) => Promise<RpcOutput<T>> {
  const { transport } = usePluginHost();
  return useCallback(
    (input: RpcCallInput<T>) => transport.callRpc(rpc, input),
    [transport, rpc],
  );
}

export type UseSettingsState =
  | {
      status: "loading";
      values: RepoWikiSettingsValues;
      revision: string;
      saving: boolean;
      saveError: string | null;
      save: (values: RepoWikiSettingsValues, revision: string) => Promise<boolean>;
    }
  | {
      status: "error";
      error: string;
      values: RepoWikiSettingsValues;
      revision: string;
      saving: boolean;
      saveError: string | null;
      save: (values: RepoWikiSettingsValues, revision: string) => Promise<boolean>;
    }
  | {
      status: "ready";
      values: RepoWikiSettingsValues;
      revision: string;
      saving: boolean;
      saveError: string | null;
      save: (values: RepoWikiSettingsValues, revision: string) => Promise<boolean>;
    };

export function useSettings<TSchema extends SettingsDefinition>(
  _def: TSchema,
): UseSettingsState {
  const { settings, settingsRevision, saving, saveError, saveSettings } = usePluginHost();
  if (!settings) {
    return {
      status: "loading",
      values: repowikiSettingsSchema.parse({}),
      revision: settingsRevision,
      saving,
      saveError,
      save: saveSettings,
    };
  }
  return {
    status: "ready",
    values: settings,
    revision: settingsRevision,
    saving,
    saveError,
    save: saveSettings,
  };
}

export function useProjects(_opts?: { orderBy?: string; hosts?: string[] }): ProjectRef[] {
  const { projects } = usePluginHost();
  return useMemo(
    () => projects.map((p) => ({ key: p.id, id: p.id, hostId: "codex-local" })),
    [projects],
  );
}

export function useProject<T = HostProjectModel | undefined>(
  ref: ProjectRef | string,
  selector?: (p: HostProjectModel) => T,
): T {
  const { projects } = usePluginHost();
  const id = typeof ref === "string" ? ref : ref.id;
  const found = projects.find((p) => p.id === id || p.rootPath === id);
  if (!found) return undefined as T;
  return selector ? selector(found) : (found as unknown as T);
}

export function useWorkspaces(_opts?: { projectId?: string }): WorkspaceRef[] {
  return [];
}

export function useWorkspace<T = HostWorkspaceModel | undefined>(
  ref: WorkspaceRef | string,
  selector?: (ws: HostWorkspaceModel) => T,
): T {
  const { projects } = usePluginHost();
  const id = typeof ref === "string" ? ref : ref.id;
  const found = projects.find((p) => p.id === id || p.rootPath === id);
  if (!found) return undefined as T;
  const ws: HostWorkspaceModel = {
    id: found.id,
    name: found.displayName,
    title: found.displayName,
    directory: found.rootPath,
    projectRootPath: found.rootPath,
    projectDisplayName: found.displayName,
  };
  return selector ? selector(ws) : (ws as unknown as T);
}

export type TranslationTree = {
  [key: string]: string | TranslationTree;
};

type DottedPaths<T> = T extends string
  ? never
  : {
      [K in keyof T & string]: T[K] extends string
        ? K
        : T[K] extends Record<string, unknown>
          ? `${K}.${DottedPaths<T[K]>}`
          : never;
    }[keyof T & string];

function resolveNestedMessage(
  tree: TranslationTree | undefined,
  key: string,
): string | undefined {
  if (!tree) return undefined;
  if (typeof tree[key] === "string") {
    return tree[key];
  }
  const parts = key.split(".");
  let cursor: string | TranslationTree | undefined = tree;
  for (const part of parts) {
    if (!cursor || typeof cursor === "string") return undefined;
    cursor = cursor[part];
  }
  return typeof cursor === "string" ? cursor : undefined;
}

export function interpolateTemplate(
  template: string,
  vars?: Record<string, string | number>,
): string {
  if (!vars) return template;
  let text = template;
  for (const [varName, value] of Object.entries(vars)) {
    const replacement = String(value);
    text = text.replace(new RegExp(`\\{\\{\\s*${varName}\\s*\\}\\}`, "g"), replacement);
    text = text.replace(new RegExp(`\\{\\s*${varName}\\s*\\}`, "g"), replacement);
  }
  return text;
}

export interface TranslationBundle<T extends TranslationTree> {
  defaultLocale: string;
  messages: Record<string, T>;
  message: (key: DottedPaths<T>) => string;
}

export function defineTranslations<T extends TranslationTree>(config: {
  defaultLocale?: string;
  resources?: Record<string, T>;
  messages?: Record<string, T>;
}): TranslationBundle<T> {
  const defaultLocale = config.defaultLocale ?? "en";
  const messages = config.resources ?? config.messages ?? {};
  return {
    defaultLocale,
    messages,
    message(key: DottedPaths<T>): string {
      const def = messages[defaultLocale];
      return resolveNestedMessage(def, String(key)) ?? String(key);
    },
  };
}

export function useTranslation<T extends TranslationTree>(
  bundle: TranslationBundle<T>,
): {
  locale: string;
  t: (
    key: DottedPaths<T>,
    vars?: Record<string, string | number>,
  ) => string;
} {
  const ctx = useContext(PluginHostContext);
  const locale = ctx?.locale || detectLocale();
  const isZh = locale.toLowerCase().startsWith("zh");
  const dict =
    (isZh ? bundle.messages["zh-CN"] ?? bundle.messages.zh : bundle.messages.en) ??
    bundle.messages[bundle.defaultLocale] ??
    Object.values(bundle.messages)[0];

  const t = useCallback(
    (
      key: DottedPaths<T>,
      vars?: Record<string, string | number>,
    ) => {
      const k = String(key);
      const raw =
        resolveNestedMessage(dict, k) ??
        resolveNestedMessage(bundle.messages[bundle.defaultLocale], k) ??
        k;
      return interpolateTemplate(raw, vars);
    },
    [dict, bundle],
  );

  return { locale, t };
}
