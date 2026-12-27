export const AGENT_PLUGINS_MANIFEST_SCHEMA: string;
export const AGENT_PLUGINS_MCP_SCHEMA: string;

export interface ZipEntryInput {
  name: string;
  data: Buffer | string;
}

export interface PackageSubmissionResult {
  outPath: string;
  version: string;
  bytes: number;
  entryNames: string[];
  sha256: string;
}

export function buildZipBuffer(entries: ZipEntryInput[]): Buffer;
export function validateSubmissionPlugin(
  pluginRoot: string,
  manifest: Record<string, unknown>,
): Promise<string[]>;
export function buildPortableAgentPluginManifest(
  codexManifest: Record<string, unknown>,
): Record<string, unknown> & {
  $schema: string;
  name: string;
  extensions: {
    "com.openai": {
      requires_local_executor: boolean;
      interface: Record<string, unknown>;
      publication?: { release_notes?: string };
    };
  };
};
export function buildPortableMcpConfig(codexMcpConfig: {
  mcpServers?: Record<
    string,
    { command?: string; args?: string[]; cwd?: string; env?: Record<string, string>; env_vars?: string[] }
  >;
}): {
  $schema: string;
  mcpServers: Record<
    string,
    { type: "stdio"; command?: string; args: string[]; cwd: string; env?: Record<string, string> }
  >;
};
export function packageCodexSubmission(
  rootDir: string,
  opts?: { outDir?: string; outPath?: string },
): Promise<PackageSubmissionResult>;
