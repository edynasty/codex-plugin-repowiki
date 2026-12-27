import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
  AGENT_PLUGINS_MANIFEST_SCHEMA,
  AGENT_PLUGINS_MCP_SCHEMA,
  buildPortableAgentPluginManifest,
  buildPortableMcpConfig,
  packageCodexSubmission,
  validateSubmissionPlugin,
} from "../../scripts/package-submission.mjs";

const execFileAsync = promisify(execFile);
const cleanupDirs: string[] = [];

afterEach(async () => {
  while (cleanupDirs.length > 0) {
    const dir = cleanupDirs.pop();
    if (dir) {
      await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined);
    }
  }
});

describe("OpenAI Codex Directory submission packager", () => {
  it("validates the live plugin manifest against OpenAI submission rules and rejects invalid fields", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const pluginRoot = path.join(repoRoot, "plugin");
    const manifest = JSON.parse(
      await fs.readFile(path.join(pluginRoot, ".codex-plugin", "plugin.json"), "utf8"),
    );

    const errors = await validateSubmissionPlugin(pluginRoot, manifest);
    expect(errors).toEqual([]);
    expect(manifest.interface.screenshots).toBeUndefined();
    expect(manifest.interface.shortDescription.length).toBeLessThanOrEqual(30);

    // Rejects forbidden screenshots, >30 char subtitle, @mentions in defaultPrompt, insecure URL, or non-desktop flag
    const brokenErrors = await validateSubmissionPlugin(pluginRoot, {
      ...manifest,
      requires_local_executor: false,
      interface: {
        ...manifest.interface,
        shortDescription: "This subtitle is deliberately much longer than 30 chars",
        category: "Unknown Category",
        defaultPrompt: ["@RepoWiki open wiki"],
        privacyPolicyURL: "http://insecure.example/privacy",
        screenshots: ["./assets/screenshot-wiki.png"],
      },
    });
    expect(brokenErrors.some((e: string) => e.includes("requires_local_executor"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("shortDescription"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("category"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("@mentions"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("privacyPolicyURL"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("interface.screenshots"))).toBe(true);
  });

  it("produces strict Agent Plugins 1.0 root plugin.json and mcp.json with $schema and no illegal top-level fields", () => {
    const portable = buildPortableAgentPluginManifest({
      name: "repowiki",
      version: "0.4.3",
      description: "RepoWiki browser",
      author: { name: "edynasty", url: "https://github.com/edynasty" },
      homepage: "https://github.com/edynasty/codex-plugin-repowiki",
      repository: "https://github.com/edynasty/codex-plugin-repowiki",
      license: "MIT",
      keywords: ["repowiki"],
      requires_local_executor: true,
      skills: "./skills/",
      mcpServers: "./.mcp.json",
      interface: {
        displayName: "RepoWiki",
        shortDescription: "Local codebase wiki browser",
        screenshots: ["./assets/screenshot-wiki.png"],
      },
    });

    expect(portable.$schema).toBe(AGENT_PLUGINS_MANIFEST_SCHEMA);
    // Strict plugin.schema.json forbids top-level skills, mcpServers, interface, requires_local_executor, apps
    const allowedRootKeys = new Set([
      "$schema",
      "name",
      "version",
      "description",
      "author",
      "homepage",
      "repository",
      "license",
      "keywords",
      "extensions",
    ]);
    for (const key of Object.keys(portable)) {
      expect(allowedRootKeys.has(key)).toBe(true);
    }
    expect(portable.extensions["com.openai"].requires_local_executor).toBe(true);
    expect(portable.extensions["com.openai"].interface.displayName).toBe("RepoWiki");
    expect(portable.extensions["com.openai"].interface.screenshots).toBeUndefined();

    const mcp = buildPortableMcpConfig({
      mcpServers: {
        repowiki: {
          command: "node",
          args: ["./dist/server.js"],
          cwd: ".",
          env_vars: ["CODEX_HOME"],
        },
      },
    });
    expect(mcp.$schema).toBe(AGENT_PLUGINS_MCP_SCHEMA);
    expect(mcp.mcpServers.repowiki).toEqual({
      type: "stdio",
      command: "node",
      args: ["${PLUGIN_ROOT}/dist/server.js"],
      cwd: "${PLUGIN_ROOT}",
    });
  });

  it("packages a valid, CRC-verified canonical Agent Plugins 1.0 submission ZIP", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submission-zip-"));
    cleanupDirs.push(tmpDir);

    const res = await packageCodexSubmission(repoRoot, { outDir: tmpDir });
    expect(res.version).toBe("0.4.3");
    expect(res.bytes).toBeGreaterThan(200_000);
    expect(res.sha256).toMatch(/^[0-9a-f]{64}$/);

    for (const required of [
      "plugin.json",
      "mcp.json",
      "package.json",
      "dist/server.js",
      "dist/app.html",
      "assets/icon.svg",
      "assets/icon-dark.svg",
      "assets/composer-icon.svg",
      "assets/composer-icon-dark.svg",
      "skills/repowiki/SKILL.md",
      "PRIVACY.md",
      "TERMS.md",
      "LICENSE",
    ]) {
      expect(res.entryNames).toContain(required);
    }

    // Legacy compatibility files and unreferenced screenshots must not be in the public submission ZIP
    for (const excluded of [
      ".codex-plugin/plugin.json",
      ".mcp.json",
      ".app.json",
      "assets/screenshot-wiki.png",
    ]) {
      expect(res.entryNames).not.toContain(excluded);
    }

    // Verify ZIP integrity and strict Agent Plugins 1.0 schema compliance via Python
    const { stdout } = await execFileAsync("python3", [
      "-c",
      `import zipfile, json, sys
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None, "CRC check failed"
root_manifest = json.loads(z.read("plugin.json"))
assert root_manifest["$schema"] == "https://agent-plugins.org/schemas/1.0.0/plugin.schema.json"
allowed = {"$schema", "name", "version", "description", "author", "homepage", "repository", "license", "keywords", "extensions"}
assert set(root_manifest.keys()).issubset(allowed), f"Illegal root keys: {set(root_manifest.keys()) - allowed}"
openai_ext = root_manifest["extensions"]["com.openai"]
assert openai_ext["requires_local_executor"] is True
ui = openai_ext["interface"]
assert "screenshots" not in ui
assert len(ui["shortDescription"]) <= 30
assert all("@" not in p for p in ui["defaultPrompt"])
root_mcp = json.loads(z.read("mcp.json"))
assert root_mcp["$schema"] == "https://agent-plugins.org/schemas/1.0.0/mcp.schema.json"
srv = root_mcp["mcpServers"]["repowiki"]
assert set(srv.keys()) == {"type", "command", "args", "cwd"}
assert srv["type"] == "stdio"
print("ZIP_OK", len(z.namelist()))`,
      res.outPath,
    ]);
    expect(stdout).toContain("ZIP_OK");
  });
});
