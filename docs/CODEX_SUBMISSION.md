# Submitting RepoWiki to the OpenAI Codex Plugin Directory

This document guides submitting `codex-plugin-repowiki` to the official OpenAI Universal Plugin Directory (`https://developers.openai.com/plugins`).

## 1. Build & Package the Submission `.zip`

From the repository root:

```bash
npm run package:codex
```

This runs `build:plugin`, validates all required OpenAI directory manifest fields, assets, HTTPS legal URLs, and absence of secrets, and writes:

```text
dist/codex-plugin-repowiki-submission-v<version>.zip
```

### What Is Inside the `.zip`

- `plugin.json` — Portable Agent Plugins root manifest (`extensions.com.openai.requires_local_executor: true`, `interface`, `skills`, `mcpServers`)
- `.codex-plugin/plugin.json` — Codex Desktop plugin manifest (`requires_local_executor: true`, theme-adaptive light/dark icons, screenshots, legal links)
- `mcp.json` — Root MCP configuration using `${PLUGIN_ROOT}` (`type: "stdio"`, `node ${PLUGIN_ROOT}/dist/server.js`)
- `.mcp.json` — Codex Desktop MCP configuration
- `dist/server.js` + `dist/app.html` — Zero-dependency bundled MCP server & single-file MCP App UI
- `assets/` — Theme-adaptive SVG icons (`icon.svg`, `icon-dark.svg`, `composer-icon.svg`, `composer-icon-dark.svg`) + `screenshot-wiki.png`
- `skills/repowiki/SKILL.md` — RepoWiki knowledge workflow skill
- `PRIVACY.md`, `TERMS.md`, `LICENSE`

## 2. Desktop-Only / Local `stdio` MCP Allowlist Requirement

Because RepoWiki runs a **local `stdio` MCP server** to read local `.rwiki/` knowledge bases and invoke the local `rwiki` CLI, it declares `requires_local_executor: true` (**Desktop only**).

Per OpenAI's Plugin Directory policy, public directory submissions containing local `stdio` MCP servers require prior **allowlist approval** from OpenAI before automated upload checks accept the package.

### Ready-to-Use Submission / Allowlist Description

- **Plugin Name:** RepoWiki (`repowiki`)
- **Category:** Developer Tools
- **Execution Mode:** Desktop only (`requires_local_executor: true`, local `stdio` MCP server, zero open network ports, strict empty-CSP MCP App iframe)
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
5. Click **Open RepoWiki** (or the global sidebar entrypoint) to open the RepoWiki browser, switch between projects, search entries, and test `@RepoWiki` composer mentions.
6. Test model-callable read-only tools: `repowiki.rwikiStatus`, `repowiki.overview`, `repowiki.search`, and `repowiki.read`.

## 4. Direct Native Distribution via Git Marketplace (Available Immediately)

While directory review / allowlist approval is pending, any Codex Desktop user can install RepoWiki natively right away:

```bash
codex plugin marketplace add edynasty/codex-plugin-repowiki --ref main --sparse plugin --sparse .agents
codex plugin add repowiki@repowiki
```
