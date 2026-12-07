import { describe, expect, it } from "vitest";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { discoverCodexProjects } from "../../src/codex/project-discovery";
import { loadCodexModelsCatalog } from "../../src/codex/models-catalog";
import {
  readAgentCitationStatus,
  syncAgentCitationBlock,
} from "../../src/codex/agent-citation";
import { locateCodexApp } from "../../src/codex/app-locator";

describe("codex/project-discovery", () => {
  it("merges highest-version state_*.sqlite projects with config.toml and deduplicates", async () => {
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-home-"));
    const repoA = await fs.mkdtemp(path.join(os.tmpdir(), "repo-a-"));
    const repoB = await fs.mkdtemp(path.join(os.tmpdir(), "repo-b-"));

    const dbPath = path.join(codexHome, "state_5.sqlite");
    const db = new DatabaseSync(dbPath);
    db.exec(`
      CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, metadata TEXT NOT NULL DEFAULT '{}', position INTEGER NOT NULL, created_at_ms INTEGER NOT NULL, updated_at_ms INTEGER NOT NULL);
      CREATE TABLE project_roots (project_id TEXT NOT NULL, position INTEGER NOT NULL, path TEXT NOT NULL, PRIMARY KEY (project_id, position));
    `);
    db.prepare("INSERT INTO projects VALUES (?, ?, '{}', 0, 1, 1)").run("p1", "Alpha");
    db.prepare("INSERT INTO project_roots VALUES (?, 0, ?)").run("p1", repoA);
    db.close();

    await fs.writeFile(
      path.join(codexHome, "config.toml"),
      `model = "gpt-5.4"\n[projects."${repoA}"]\n[projects."${repoB}"]\n`,
      "utf8",
    );

    const items = await discoverCodexProjects({ codexHome, filterExisting: true });
    expect(items.map((p) => p.rootPath)).toEqual([repoA, repoB]);
    expect(items[0].name).toBe("Alpha");
    expect(items[0].source).toBe("codex-sqlite");
    expect(items[1].source).toBe("codex-config");
  });

  it("degrades cleanly to config.toml when state sqlite is corrupt or has drifted schema", async () => {
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-corrupt-"));
    const repoC = await fs.mkdtemp(path.join(os.tmpdir(), "repo-c-"));
    await fs.writeFile(path.join(codexHome, "state_9.sqlite"), "not a sqlite database", "utf8");
    await fs.writeFile(path.join(codexHome, "config.toml"), `[projects."${repoC}"]\n`, "utf8");

    const items = await discoverCodexProjects({ codexHome, filterExisting: true });
    expect(items).toHaveLength(1);
    expect(items[0].rootPath).toBe(repoC);
    expect(items[0].source).toBe("codex-config");
  });
});

describe("codex/models-catalog", () => {
  it("reads default model, reasoning effort, and cached models", async () => {
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-models-"));
    await fs.writeFile(
      path.join(codexHome, "config.toml"),
      `model = "gpt-5.4"\nmodel_reasoning_effort = "high"\n`,
      "utf8",
    );
    await fs.writeFile(
      path.join(codexHome, "models_cache.json"),
      JSON.stringify({ models: [{ slug: "gpt-5.4", display_name: "GPT-5.4" }, { slug: "o4-mini", display_name: "o4-mini" }] }),
      "utf8",
    );

    const catalog = await loadCodexModelsCatalog({ codexHome });
    expect(catalog.defaultModel).toBe("gpt-5.4");
    expect(catalog.defaultReasoningEffort).toBe("high");
    expect(catalog.models.map((m) => m.id)).toContain("gpt-5.4");
    expect(catalog.models.map((m) => m.id)).toContain("o4-mini");
  });
});

describe("codex/agent-citation", () => {
  it("backs up AGENTS.md once, preserves user text, is idempotent, and cleanly removes on disable", async () => {
    const codexHome = await fs.mkdtemp(path.join(os.tmpdir(), "codex-cite-"));
    const agentsFile = path.join(codexHome, "AGENTS.md");
    await fs.writeFile(agentsFile, "# My Global Rules\nKeep diffs small.\n", "utf8");

    expect((await readAgentCitationStatus({ codexHome })).enabled).toBe(false);

    const first = await syncAgentCitationBlock(true, { codexHome });
    expect(first.changed).toBe(true);
    expect(first.backupPath).toBe(path.join(codexHome, "AGENTS.md.repowiki.bak"));
    const afterEnable = await fs.readFile(agentsFile, "utf8");
    expect(afterEnable).toContain("# My Global Rules");
    expect(afterEnable).toContain("<!-- repowiki:begin -->");
    expect(afterEnable).toContain("<!-- repowiki:end -->");

    const second = await syncAgentCitationBlock(true, { codexHome });
    expect(second.changed).toBe(false);

    const disabled = await syncAgentCitationBlock(false, { codexHome });
    expect(disabled.changed).toBe(true);
    const afterDisable = await fs.readFile(agentsFile, "utf8");
    expect(afterDisable).toContain("# My Global Rules");
    expect(afterDisable).not.toContain("<!-- repowiki:begin -->");
  });
});

describe("codex/app-locator", () => {
  it("prefers override, then Codex.app, then ChatGPT.app only when bundle ID is com.openai.codex", async () => {
    const custom = await locateCodexApp({
      appPath: "/Custom/Codex.app",
      platform: "darwin",
      existsFn: async (p) => p === "/Custom/Codex.app/Contents/MacOS/Codex",
    });
    expect(custom?.kind).toBe("custom");

    const unified = await locateCodexApp({
      platform: "darwin",
      homeDir: "/Users/test",
      existsFn: async (p) => p === "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
      readPlistId: async () => "com.openai.codex",
    });
    expect(unified?.kind).toBe("chatgpt");
    expect(unified?.executablePath).toBe("/Applications/ChatGPT.app/Contents/MacOS/ChatGPT");

    const wrongBundle = await locateCodexApp({
      platform: "darwin",
      homeDir: "/Users/test",
      existsFn: async (p) => p === "/Applications/ChatGPT.app/Contents/MacOS/ChatGPT",
      readPlistId: async () => "com.openai.chat",
    });
    expect(wrongBundle).toBeNull();

    const win = await locateCodexApp({
      platform: "win32",
      homeDir: "C:\\Users\\test",
      env: { LOCALAPPDATA: "C:\\Users\\test\\AppData\\Local" },
      existsFn: async (p) => p.endsWith("Programs\\Codex\\Codex.exe"),
    });
    expect(win?.kind).toBe("codex");
  });
});
