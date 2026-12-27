import { execFile } from "node:child_process";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { promisify } from "node:util";
import { afterEach, describe, expect, it } from "vitest";
import {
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
  it("validates the live plugin manifest, compliance URLs, screenshots, and assets", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const pluginRoot = path.join(repoRoot, "plugin");
    const manifest = JSON.parse(
      await fs.readFile(path.join(pluginRoot, ".codex-plugin", "plugin.json"), "utf8"),
    );

    const errors = await validateSubmissionPlugin(pluginRoot, manifest);
    expect(errors).toEqual([]);

    // Rejects missing HTTPS privacy URL or missing desktop-only flag
    const brokenErrors = await validateSubmissionPlugin(pluginRoot, {
      ...manifest,
      requires_local_executor: false,
      interface: {
        ...manifest.interface,
        privacyPolicyURL: "http://insecure.example/privacy",
        screenshots: [],
      },
    });
    expect(brokenErrors.some((e: string) => e.includes("requires_local_executor"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("privacyPolicyURL"))).toBe(true);
    expect(brokenErrors.some((e: string) => e.includes("screenshots"))).toBe(true);
  });

  it("produces portable Agent Plugins root plugin.json and ${PLUGIN_ROOT} mcp.json", () => {
    const portable = buildPortableAgentPluginManifest({
      name: "repowiki",
      version: "0.4.3",
      requires_local_executor: true,
      mcpServers: "./.mcp.json",
      interface: { displayName: "RepoWiki" },
    });
    expect(portable.mcpServers).toBe("./mcp.json");
    expect(portable.extensions["com.openai"].requires_local_executor).toBe(true);
    expect(portable.extensions["com.openai"].interface.displayName).toBe("RepoWiki");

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
    expect(mcp.mcpServers.repowiki.type).toBe("stdio");
    expect(mcp.mcpServers.repowiki.args).toEqual(["${PLUGIN_ROOT}/dist/server.js"]);
    expect(mcp.mcpServers.repowiki.cwd).toBe("${PLUGIN_ROOT}");
  });

  it("packages a valid, CRC-verified submission ZIP containing both portable and .codex-plugin layouts", async () => {
    const repoRoot = path.resolve(import.meta.dirname, "..", "..");
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "codex-submission-zip-"));
    cleanupDirs.push(tmpDir);

    const res = await packageCodexSubmission(repoRoot, { outDir: tmpDir });
    expect(res.version).toBe("0.4.3");
    expect(res.bytes).toBeGreaterThan(500_000);
    expect(res.sha256).toMatch(/^[0-9a-f]{64}$/);

    for (const required of [
      "plugin.json",
      "mcp.json",
      ".codex-plugin/plugin.json",
      ".mcp.json",
      "package.json",
      "dist/server.js",
      "dist/app.html",
      "assets/icon.svg",
      "assets/icon-dark.svg",
      "assets/composer-icon.svg",
      "assets/composer-icon-dark.svg",
      "assets/screenshot-wiki.png",
      "skills/repowiki/SKILL.md",
      "PRIVACY.md",
      "TERMS.md",
      "LICENSE",
    ]) {
      expect(res.entryNames).toContain(required);
    }

    // Verify ZIP integrity via Python's stdlib zipfile testzip()
    const { stdout } = await execFileAsync("python3", [
      "-c",
      `import zipfile, json, sys
z = zipfile.ZipFile(sys.argv[1])
assert z.testzip() is None, "CRC check failed"
root_manifest = json.loads(z.read("plugin.json"))
assert root_manifest["extensions"]["com.openai"]["requires_local_executor"] is True
root_mcp = json.loads(z.read("mcp.json"))
assert root_mcp["mcpServers"]["repowiki"]["type"] == "stdio"
print("ZIP_OK", len(z.namelist()))`,
      res.outPath,
    ]);
    expect(stdout).toContain("ZIP_OK");
  });
});
