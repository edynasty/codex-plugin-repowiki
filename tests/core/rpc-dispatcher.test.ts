import { describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { LocalSettingsStore } from "../../src/core/settings-store";
import { createHandlers } from "../../src/core/handlers";
import {
  syncSettingsToRwikiConfig,
  WikiJobManager,
} from "../../src/core/rwiki";
import {
  createRpcDispatcher,
  RpcNotFoundError,
  RpcValidationError,
} from "../../src/daemon/rpc-dispatcher";
import { repowikiSettingsSchema } from "../../src/shared/settings";

describe("daemon/rpc-dispatcher & migrated core handlers", () => {
  it("rejects unknown RPCs and invalid Zod inputs", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-disp-"));
    const store = new LocalSettingsStore(path.join(dir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(store, jobs));

    await expect(dispatcher.dispatch("repowiki.does-not-exist", {})).rejects.toBeInstanceOf(
      RpcNotFoundError,
    );
    await expect(
      dispatcher.dispatch("repowiki.projects-summary", { roots: "not-an-array" }),
    ).rejects.toBeInstanceOf(RpcValidationError);
  });

  it("round-trips custom projects registry and reads codex providers catalog", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-reg-"));
    const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-repo-"));
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-home-"));
    await fs.writeFile(
      path.join(codexHome, "config.toml"),
      `model = "gpt-5.4"\nmodel_reasoning_effort = "medium"\n`,
      "utf8",
    );
    process.env.CODEX_REPOWIKI_CONFIG_DIR = dir;
    process.env.CODEX_HOME = codexHome;
    try {
      const store = new LocalSettingsStore(path.join(dir, "settings.json"));
      const jobs = new WikiJobManager();
      const dispatcher = createRpcDispatcher(createHandlers(store, jobs));

      const upserted = (await dispatcher.dispatch("repowiki.custom-projects-upsert", {
        projects: [{ rootPath: repoDir, name: "DemoRepo" }],
      })) as { ok: boolean; customProjects: Array<{ id: string; rootPath: string }> };
      expect(upserted.ok).toBe(true);
      expect(upserted.customProjects).toHaveLength(1);

      const registry = (await dispatcher.dispatch("repowiki.registry-get", {})) as {
        customProjects: Array<{ id: string; rootPath: string }>;
      };
      expect(registry.customProjects[0].rootPath).toBe(await fs.realpath(repoDir));

      const providers = (await dispatcher.dispatch("repowiki.codex-providers", {})) as {
        providers: Array<{ id: string; models: Array<{ id: string }> }>;
        error: string | null;
      };
      expect(providers.error).toBeNull();
      expect(providers.providers[0].id).toBe("codex");
      expect(providers.providers[0].models.some((m) => m.id === "gpt-5.4")).toBe(true);

      const removed = (await dispatcher.dispatch("repowiki.custom-projects-remove", {
        id: upserted.customProjects[0].id,
      })) as { ok: boolean; customProjects: unknown[] };
      expect(removed.ok).toBe(true);
      expect(removed.customProjects).toHaveLength(0);
    } finally {
      delete process.env.CODEX_REPOWIKI_CONFIG_DIR;
      delete process.env.CODEX_HOME;
    }
  });

  it("never writes apiKey into ~/.config/rwiki/config.yaml", async () => {
    const tmpHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-cfg-"));
    const cfgPath = path.join(tmpHome, "rwiki-config.yaml");
    const settings = repowikiSettingsSchema.parse({
      executorMode: "api",
      apiKey: "sk-super-secret-value-999",
      apiKeyEnv: "DEEPSEEK_API_KEY",
      baseUrl: "https://api.deepseek.com/v1",
      model: "deepseek-chat",
    });

    const result = await syncSettingsToRwikiConfig(settings, cfgPath);
    expect(result.ok).toBe(true);
    const written = await fs.readFile(cfgPath, "utf8");
    expect(written).not.toContain("sk-super-secret-value-999");
    expect(written).toContain("DEEPSEEK_API_KEY");
  });
});
