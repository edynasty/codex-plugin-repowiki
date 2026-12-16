import { z } from "zod";
import { defineSettings } from "./protocol";

// Disable Zod v4 JIT (`new Function`) before any schema is constructed so renderer
// parsing works cleanly under strict Electron CSP without `'unsafe-eval'`.
z.config({ jitless: true });

export const executorModeSchema = z.enum(["codex", "api", "agent", "rwiki-config"]);
export type ExecutorMode = z.infer<typeof executorModeSchema>;

export const providerPresetSchema = z.enum([
  "deepseek",
  "openai",
  "openrouter",
  "ollama",
  "custom",
]);
export type ProviderPreset = z.infer<typeof providerPresetSchema>;

export const apiProtocolSchema = z.enum(["openai-chat", "openai-responses"]);
export type ApiProtocol = z.infer<typeof apiProtocolSchema>;

export const agentPresetSchema = z.enum([
  "codex",
  "claude",
  "opencode",
  "omp",
  "agy",
  "cursor",
]);
export type AgentPreset = z.infer<typeof agentPresetSchema>;

export const reasoningEffortSchema = z.enum([
  "",
  "low",
  "medium",
  "high",
  "xhigh",
  "max",
]);
export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;

export const wikiLanguageSchema = z.enum(["zh-CN", "en"]);
export type WikiLanguage = z.infer<typeof wikiLanguageSchema>;

export interface ProviderPresetDefaults {
  label: string;
  baseUrl: string;
  model: string;
  protocol: ApiProtocol;
  apiKeyEnv: string;
}

export const PROVIDER_PRESET_DEFAULTS: Record<ProviderPreset, ProviderPresetDefaults> = {
  deepseek: {
    label: "DeepSeek",
    baseUrl: "https://api.deepseek.com/v1",
    model: "deepseek-chat",
    protocol: "openai-chat",
    apiKeyEnv: "DEEPSEEK_API_KEY",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1",
    protocol: "openai-chat",
    apiKeyEnv: "OPENAI_API_KEY",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "deepseek/deepseek-chat-v3-0324",
    protocol: "openai-chat",
    apiKeyEnv: "OPENROUTER_API_KEY",
  },
  ollama: {
    label: "Ollama (Local)",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5-coder:14b",
    protocol: "openai-chat",
    apiKeyEnv: "OLLAMA_API_KEY",
  },
  custom: {
    label: "Custom OpenAI-Compatible",
    baseUrl: "",
    model: "",
    protocol: "openai-chat",
    apiKeyEnv: "RWIKI_LLM_API_KEY",
  },
};

export const repowikiSettingsSchema = z.object({
  rwikiPath: z.string().default(""),
  executorMode: executorModeSchema.default("codex"),
  profileName: z.string().default("codex-default"),

  // Codex Executor selection (reads ~/.codex/config.toml & models_cache.json)
  codexModel: z.string().default(""),
  codexReasoningEffort: reasoningEffortSchema.default(""),
  // Optional Antigravity Console account ID ("", "default", or profile ID) for agy agent preset
  agyAccount: z.string().default(""),

  // Direct API provider configuration
  providerPreset: providerPresetSchema.default("deepseek"),
  protocol: apiProtocolSchema.default("openai-chat"),
  baseUrl: z.string().default("https://api.deepseek.com/v1"),
  model: z.string().default("deepseek-chat"),
  apiKeyEnv: z.string().default("DEEPSEEK_API_KEY"),
  // Optional secret held in local 0600 settings.json only; NEVER written to rwiki config.yaml or logs.
  apiKey: z.string().default(""),
  reasoningEffort: reasoningEffortSchema.default(""),

  // Context window & new-input caps
  contextTokens: z.number().int().min(0).max(1000000).default(0),
  maxReadLines: z.number().int().min(40).max(400).default(150),
  maxToolBytes: z.number().int().min(4096).max(65536).default(12288),
  maxOutputTokens: z.number().int().min(0).default(0),

  // External Coding Agent CLI configuration
  agentPreset: agentPresetSchema.default("codex"),
  agentModel: z.string().default(""),
  agentProfile: z.string().default(""),
  agentReasoningEffort: reasoningEffortSchema.default(""),

  // Run & UI preferences
  defaultLanguage: wikiLanguageSchema.default("zh-CN"),
  concurrency: z.number().int().min(1).max(16).default(2),
  maxRequests: z.number().int().min(-1).default(0),
  maxTokens: z.number().int().min(-1).default(0),
  timeoutSeconds: z.number().int().min(0).max(86400).default(0),
  syncToRwikiConfig: z.boolean().default(true),
  showWorkspaceBadges: z.boolean().default(false),
  // Opt-in by default so startup stays strictly read-only toward ~/.codex/
  agentCitationEnabled: z.boolean().default(false),
});

export type RepoWikiSettingsValues = z.infer<typeof repowikiSettingsSchema>;

export const repowikiSettings = defineSettings({
  id: "repowiki",
  scope: "host",
  version: 2,
  schema: repowikiSettingsSchema,
  migrate(values, fromVersion) {
    if (fromVersion < 2 && values && typeof values === "object") {
      const obj = { ...(values as Record<string, unknown>) };
      if (obj.timeoutSeconds === 300) {
        obj.timeoutSeconds = 0;
      }
      if (obj.executorMode === "paseo") {
        obj.executorMode = "codex";
      }
      return obj;
    }
    return values;
  },
});
