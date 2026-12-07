import * as fs from "node:fs/promises";
import * as path from "node:path";
import { getCodexHome } from "./project-discovery";

export interface CodexModelOption {
  id: string;
  label: string;
  isDefault: boolean;
}

export interface CodexModelsCatalog {
  defaultModel: string;
  defaultReasoningEffort: string;
  models: CodexModelOption[];
}

function parseTopLevelTomlString(raw: string, key: string): string {
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    if (trimmed.startsWith("[")) break;
    const match = new RegExp(`^${key}\\s*=\\s*"([^"]*)"`).exec(trimmed);
    if (match) return match[1].trim();
  }
  return "";
}

export async function loadCodexModelsCatalog(opts: {
  codexHome?: string;
} = {}): Promise<CodexModelsCatalog> {
  const codexHome = getCodexHome(opts.codexHome);
  let defaultModel = "";
  let defaultReasoningEffort = "";

  try {
    const toml = await fs.readFile(path.join(codexHome, "config.toml"), "utf8");
    defaultModel = parseTopLevelTomlString(toml, "model");
    defaultReasoningEffort = parseTopLevelTomlString(toml, "model_reasoning_effort");
  } catch {
    // config.toml missing or unreadable
  }

  const seen = new Map<string, CodexModelOption>();
  if (defaultModel) {
    seen.set(defaultModel, {
      id: defaultModel,
      label: defaultModel,
      isDefault: true,
    });
  }

  try {
    const rawCache = await fs.readFile(path.join(codexHome, "models_cache.json"), "utf8");
    const parsed = JSON.parse(rawCache) as {
      models?: Array<{
        slug?: string;
        id?: string;
        display_name?: string;
        displayName?: string;
        name?: string;
      }>;
    };
    const list = Array.isArray(parsed?.models) ? parsed.models : [];
    for (const item of list) {
      const id = (item.slug || item.id || item.name || "").trim();
      if (!id) continue;
      const label = (item.display_name || item.displayName || id).trim();
      if (!seen.has(id)) {
        seen.set(id, {
          id,
          label,
          isDefault: id === defaultModel,
        });
      } else if (id === defaultModel) {
        seen.set(id, { id, label, isDefault: true });
      }
    }
  } catch {
    // models_cache.json missing or unreadable
  }

  return {
    defaultModel,
    defaultReasoningEffort,
    models: Array.from(seen.values()),
  };
}
