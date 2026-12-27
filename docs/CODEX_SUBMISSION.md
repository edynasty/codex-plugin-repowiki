# Submitting RepoWiki to the OpenAI Codex Plugin Directory

This document guides submitting `codex-plugin-repowiki` to the official OpenAI Universal Plugin Directory (`https://developers.openai.com/plugins`).

## 1. Build & Package the Submission `.zip`

From the repository root:

```bash
npm run package:codex
```

This runs `build:plugin`, validates all OpenAI directory manifest rules (strict Agent Plugins 1.0 schema, `shortDescription` ≤ 30 chars, no `interface.screenshots`, no `@mentions` in `defaultPrompt`, square ≥ 48×48 SVG icons, HTTPS legal URLs, no `.app.json`, and zero secrets), and writes:

```text
dist/codex-plugin-repowiki-submission-v<version>.zip
```

### What Is Inside the `.zip`

- `plugin.json` — Strict Agent Plugins 1.0 root manifest (`$schema`, package identity, `extensions.com.openai.requires_local_executor: true`, `extensions.com.openai.interface`, `extensions.com.openai.publication.release_notes`)
- `mcp.json` — Strict Agent Plugins 1.0 root MCP configuration (`$schema`, `type: "stdio"`, `node ${PLUGIN_ROOT}/dist/server.js`, `cwd: "${PLUGIN_ROOT}"`)
- `dist/server.js` + `dist/app.html` — Zero-dependency bundled MCP server & single-file MCP App UI
- `assets/` — Theme-adaptive square 64×64 SVG icons (`icon.svg`, `icon-dark.svg`) and monochrome MCP tool icons (`composer-icon.svg`, `composer-icon-dark.svg`)
- `skills/repowiki/SKILL.md` — RepoWiki knowledge workflow skill
- `package.json`, `PRIVACY.md`, `TERMS.md`, `LICENSE`

> **Note:** Repository compatibility files (`plugin/.codex-plugin/plugin.json` and `plugin/.mcp.json`) remain in Git for Codex Desktop Git Marketplace installation, while OpenAI's directory uploader derives compatibility overlays automatically from the canonical root `plugin.json` and `mcp.json`.

## 2. Desktop-Only / Local `stdio` MCP Allowlist Requirement

Because RepoWiki runs a **local `stdio` MCP server** to read local `.rwiki/` knowledge bases and invoke the local `rwiki` CLI, it declares `extensions.com.openai.requires_local_executor: true` (**Desktop only**).

Per OpenAI's [Submit desktop-only plugins](https://developers.openai.com/plugins/deploy/desktop-only) policy, public directory submissions containing local `stdio` MCP servers require prior **organization allowlist approval** from OpenAI before automated upload checks accept the local MCP server (otherwise the portal may report `mcp_configuration_excluded` or disallow `requires_local_executor`).

### Ready-to-Use Submission / Allowlist Description

- **Plugin Name:** RepoWiki (`repowiki`)
- **Category:** Developer Tools
- **Execution Mode:** Desktop only (`extensions.com.openai.requires_local_executor: true`, local `stdio` MCP server, zero open network ports, strict empty-CSP MCP App iframe)
- **Repository:** `https://github.com/edynasty/codex-plugin-repowiki`
- **Privacy Policy:** `https://github.com/edynasty/codex-plugin-repowiki/blob/main/PRIVACY.md`
- **Terms of Service:** `https://github.com/edynasty/codex-plugin-repowiki/blob/main/TERMS.md`
- **Support URL:** `https://github.com/edynasty/codex-plugin-repowiki/issues`
- **Summary for Reviewers:**
  RepoWiki embeds a local-first repository knowledge base browser, Wiki Assistant, stats dashboard, and documentation sync UI directly inside Codex Desktop via `@openai/mcp-extensions`. All repository reads and writes stay local; `rwiki` binary installation is strictly user-confirmed and SHA-256 verified against GitHub Releases `checksums.txt`.

## 3. Reviewer Verification Steps

1. Install Node.js >= 20 and open Codex Desktop (`26.1204+`).
2. Install the plugin package and open **Settings → Plugins → RepoWiki**.
3. Verify the light & dark theme-adaptive RepoWiki icon renders cleanly when switching Codex Desktop appearance.
4. Click **rwiki CLI Check / Install / Upgrade** to verify automatic `rwiki` detection and GitHub Releases version checking.
5. Click **Open RepoWiki** (or the global sidebar entrypoint) to open the RepoWiki browser, switch between projects, search entries, and test RepoWiki composer mentions.
6. Test model-callable read-only tools: `repowiki.rwikiStatus`, `repowiki.overview`, `repowiki.search`, and `repowiki.read`.

## 4. Direct Native Distribution via Git Marketplace (Available Immediately)

While directory review / allowlist approval is pending, any Codex Desktop user can install RepoWiki natively right away:

```bash
codex plugin marketplace add edynasty/codex-plugin-repowiki --ref main --sparse plugin --sparse .agents
codex plugin add repowiki@repowiki
```
