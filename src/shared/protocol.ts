import type { z } from "zod";
import type { RepoWikiSettingsValues } from "./settings";

export interface RpcDefinition<
  TInput extends z.ZodTypeAny = z.ZodTypeAny,
  TOutput extends z.ZodTypeAny = z.ZodTypeAny,
> {
  readonly name: string;
  readonly input: TInput;
  readonly output: TOutput;
}

export function defineRpc<
  TInput extends z.ZodTypeAny,
  TOutput extends z.ZodTypeAny,
>(def: RpcDefinition<TInput, TOutput>): RpcDefinition<TInput, TOutput> {
  return def;
}

export type RpcInput<T extends RpcDefinition> = z.output<T["input"]>;
export type RpcCallInput<T extends RpcDefinition> = z.input<T["input"]>;
export type RpcOutput<T extends RpcDefinition> = z.output<T["output"]>;

export interface SettingsDefinition<TSchema extends z.ZodTypeAny = z.ZodTypeAny> {
  readonly id: string;
  readonly scope: "host";
  readonly version: number;
  readonly schema: TSchema;
  readonly migrate?: (values: unknown, fromVersion: number) => unknown;
}

export function defineSettings<TSchema extends z.ZodTypeAny>(
  def: SettingsDefinition<TSchema>,
): SettingsDefinition<TSchema> {
  return def;
}

export interface DiscoveredProject {
  id: string;
  name: string;
  rootPath: string;
  source: "codex-sqlite" | "codex-config" | "custom";
}

export interface HostTransport {
  callRpc<T extends RpcDefinition>(
    rpc: T,
    input: RpcCallInput<T>,
  ): Promise<RpcOutput<T>>;
  callRpcByName(name: string, input: unknown): Promise<unknown>;
  getSettings(): Promise<RepoWikiSettingsValues>;
  updateSettings(
    patch: Partial<RepoWikiSettingsValues>,
  ): Promise<RepoWikiSettingsValues>;
  listProjects(): Promise<DiscoveredProject[]>;
  getActiveProjectPath(): string | null;
  onActiveProjectChange(cb: (rootPath: string | null) => void): () => void;
  onThemeChange(
    cb: (mode: "light" | "dark", vars: Record<string, string>) => void,
  ): () => void;
}
