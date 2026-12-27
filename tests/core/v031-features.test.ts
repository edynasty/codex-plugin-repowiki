import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { describe, expect, it } from "vitest";
import { createHandlers } from "../../src/core/handlers";
import {
  deriveGithubWikiGitUrl,
  parseGithubRemoteUrl,
} from "../../src/core/github-wiki-sync";
import { buildRwikiConfigYaml, WikiJobManager } from "../../src/core/rwiki";
import { LocalSettingsStore } from "../../src/core/settings-store";
import {
  assertValidWikiEntryId,
  computeCompactDiff,
  readKnowledgeEntrySafe,
  writeKnowledgeEntryAtomic,
} from "../../src/core/wiki-chat";
import {
  assertConfinedNoSymlinkPath,
  getCustomGenerationPrompt,
  isWorkspaceIgnored,
  setCustomGenerationPrompt,
  setWorkspaceIgnored,
} from "../../src/core/workspace-registry";
import { createRpcDispatcher } from "../../src/daemon/rpc-dispatcher";
import { getDefaultGenerationPrompt } from "../../src/shared/rpc";
import { repowikiSettingsSchema } from "../../src/shared/settings";

describe("v0.3.1 feature parity & security hardening", () => {
  it("registers all 54 RPCs including rwiki status, assistant, stats, triggers, ignore, GitHub publish, and generic Git sync", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-v031-disp-"));
    const store = new LocalSettingsStore(path.join(dir, "settings.json"));
    const jobs = new WikiJobManager();
    const dispatcher = createRpcDispatcher(createHandlers(store, jobs));
    const names = new Set(dispatcher.names());

    expect(names.size).toBe(54);
    for (const expected of [
      "repowiki.rwiki-status",
      "repowiki.ignored-workspaces-set",
      "repowiki.trigger-history",
      "repowiki.trigger-auto-update",
      "repowiki.chat-send",
      "repowiki.chat-proposal-action",
      "repowiki.chat-reset",
      "repowiki.github-sync-status",
      "repowiki.github-sync-install",
      "repowiki.github-sync-push",
      "repowiki.github-sync-autopush",
      "repowiki.github-pages-status",
      "repowiki.github-pages-publish",
      "repowiki.github-pages-autopublish",
      "repowiki.github-pages-install-workflow",
      "repowiki.stats",
    ]) {
      expect(names.has(expected)).toBe(true);
    }
  });

  it("enforces safe Wiki entry IDs and blocks symlink escapes on knowledge reads/writes", async () => {
    expect(assertValidWikiEntryId("architecture/overview")).toBe("architecture/overview");
    expect(() => assertValidWikiEntryId("")).toThrow();
    expect(() => assertValidWikiEntryId("../secret")).toThrow();
    expect(() => assertValidWikiEntryId("a/../../escape")).toThrow();
    expect(() => assertValidWikiEntryId("/etc/passwd")).toThrow();
    expect(() => assertValidWikiEntryId("bad\0id")).toThrow();

    const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-chat-sec-"));
    const outsideDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-outside-"));
    const knowledgeDir = path.join(repoDir, ".rwiki", "knowledge");
    await fs.mkdir(knowledgeDir, { recursive: true });
    await fs.writeFile(path.join(outsideDir, "secret.md"), "TOP SECRET", "utf8");
    await fs.symlink(outsideDir, path.join(knowledgeDir, "linked"));

    await expect(readKnowledgeEntrySafe(repoDir, "linked/secret")).rejects.toThrow(/symlink/i);
    await expect(writeKnowledgeEntryAtomic(repoDir, "linked/pwn", "bad")).rejects.toThrow(
      /symlink/i,
    );

    const writtenPath = await writeKnowledgeEntryAtomic(
      repoDir,
      "guides/getting-started",
      "# Hello\n\nWorld\n",
    );
    expect(writtenPath).toContain("guides");
    const loaded = await readKnowledgeEntrySafe(repoDir, "guides/getting-started");
    expect(loaded.content).toContain("# Hello");

    await expect(
      assertConfinedNoSymlinkPath(knowledgeDir, path.join(knowledgeDir, "linked", "secret.md")),
    ).rejects.toThrow(/symbolic link/i);
  });

  it("validates GitHub remote URLs strictly and rejects flag-like or non-GitHub inputs", () => {
    expect(parseGithubRemoteUrl("https://github.com/edynasty/codex-plugin-repowiki.git")).toEqual({
      host: "github.com",
      ownerRepo: "edynasty/codex-plugin-repowiki",
      wikiUrl: "https://github.com/edynasty/codex-plugin-repowiki/wiki",
    });
    expect(parseGithubRemoteUrl("git@github.com:edynasty/RepoWiki.git")?.ownerRepo).toBe(
      "edynasty/RepoWiki",
    );
    expect(parseGithubRemoteUrl("--upload-pack=evil")).toBeNull();
    expect(parseGithubRemoteUrl("https://gitlab.com/org/repo.git")).toBeNull();

    expect(deriveGithubWikiGitUrl("https://github.com/edynasty/RepoWiki.git")).toBe(
      "https://github.com/edynasty/RepoWiki.wiki.git",
    );
    expect(deriveGithubWikiGitUrl("--option=bad")).toBeNull();
  });

  it("persists ignored workspaces and per-language custom generation prompts", async () => {
    const configDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-v031-cfg-"));
    const repoDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-rwiki-v031-repo-"));
    process.env.CODEX_REPOWIKI_CONFIG_DIR = configDir;
    try {
      expect(await isWorkspaceIgnored(repoDir)).toBe(false);
      await setWorkspaceIgnored(repoDir, true);
      expect(await isWorkspaceIgnored(repoDir)).toBe(true);
      await setWorkspaceIgnored(repoDir, false);
      expect(await isWorkspaceIgnored(repoDir)).toBe(false);

      await setCustomGenerationPrompt(repoDir, "zh-CN", "请重点输出核心调用链。");
      expect(await getCustomGenerationPrompt(repoDir, "zh-CN")).toBe("请重点输出核心调用链。");
      expect(await getCustomGenerationPrompt(repoDir, "en")).toBeNull();

      expect(getDefaultGenerationPrompt("en")).toContain("Plan a clean multi-level Wiki catalog");
      expect(getDefaultGenerationPrompt("zh-CN")).toContain("多级 Wiki 目录");
    } finally {
      delete process.env.CODEX_REPOWIKI_CONFIG_DIR;
    }
  });

  it("computes compact diffs and writes agy account env into rwiki config yaml", () => {
    const diff = computeCompactDiff("a\nb\nc\n", "a\nb2\nc\nd\n");
    expect(diff.addedLines).toBe(2);
    expect(diff.removedLines).toBe(1);
    expect(diff.diffLines.some((l) => l.type === "add" && l.text === "b2")).toBe(true);

    const settings = repowikiSettingsSchema.parse({
      executorMode: "agent",
      agentPreset: "agy",
      agentModel: "gemini-2.5-pro",
      agentReasoningEffort: "high",
      agyAccount: "work-profile",
    });
    const yaml = buildRwikiConfigYaml(settings, {
      HOME: "/tmp/fake-agy-profile-home",
      ANTIGRAVITY_CLI_DIR: "/tmp/fake-agy-profile-home/.gemini/antigravity-cli",
    });
    expect(yaml).toContain('preset: "agy"');
    expect(yaml).toContain('model: "gemini-2.5-pro"');
    expect(yaml).toContain('reasoning_effort: "high"');
    expect(yaml).toContain("env:");
    expect(yaml).toContain("ANTIGRAVITY_CLI_DIR:");
    expect(yaml).toMatch(/^budget:\n  max_tokens: -1$/m);
  });

  it("writes budget.max_tokens: -1 for codex/agent mode when maxTokens is 0 and preserves explicit or api defaults", () => {
    const codexDefault = repowikiSettingsSchema.parse({
      executorMode: "codex",
      maxTokens: 0,
      maxRequests: 0,
    });
    expect(buildRwikiConfigYaml(codexDefault)).toMatch(/^budget:\n  max_tokens: -1$/m);

    const agentDefault = repowikiSettingsSchema.parse({
      executorMode: "agent",
      agentPreset: "agy",
      maxTokens: 0,
      maxRequests: 0,
    });
    expect(buildRwikiConfigYaml(agentDefault)).toMatch(/^budget:\n  max_tokens: -1$/m);

    const explicitAgent = repowikiSettingsSchema.parse({
      executorMode: "agent",
      agentPreset: "agy",
      maxTokens: 5_000_000,
      maxRequests: 100,
    });
    const explicitYaml = buildRwikiConfigYaml(explicitAgent);
    expect(explicitYaml).toContain("max_requests: 100");
    expect(explicitYaml).toContain("max_tokens: 5000000");

    const apiDefault = repowikiSettingsSchema.parse({
      executorMode: "api",
      baseUrl: "https://api.example.com/v1",
      model: "test-model",
      maxTokens: 0,
      maxRequests: 0,
    });
    const apiYaml = buildRwikiConfigYaml(apiDefault);
    expect(apiYaml).not.toMatch(/^budget:/m);
    expect(apiYaml).not.toContain("max_tokens:");
  });
});
