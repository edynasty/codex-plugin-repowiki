# Privacy Policy — RepoWiki for Codex (`codex-plugin-repowiki`)

Last updated: December 27, 2026

RepoWiki for Codex (`codex-plugin-repowiki`) is a local-first open-source developer tool maintained by `edynasty` under the MIT License. We do not operate a backend service for this plugin and we do not collect, sell, or share user telemetry, personal data, or source code.

## 1. Data Accessed Locally on Your Device

When you install and enable RepoWiki inside Codex Desktop, the local `stdio` MCP server runs strictly on your own machine and accesses:

- **Local repositories you open or add:** Reads source code structure and `.rwiki/` knowledge base files to browse, search, verify, and generate documentation.
- **Codex workspace discovery (read-only):** Reads local `~/.codex/state_*.sqlite`, `~/.codex/config.toml`, and `~/.codex/models_cache.json` solely to list your local Codex projects and available models.
- **Local plugin settings:** Stores your preferences (such as `rwikiPath`, `concurrency`, language, and workspace registry) in `~/.config/codex-repowiki/` (or `%APPDATA%\codex-repowiki\` on Windows) with owner-only (`0600`) file permissions.
- **Optional `~/.codex/AGENTS.md` citation block:** Disabled by default. Only modified when you explicitly toggle it on in settings.

## 2. External Network Requests

RepoWiki makes outbound network requests **only** in the following cases:

1. **`rwiki` CLI version check & installation:** Queries `https://github.com/edynasty/RepoWiki/releases/latest` to check for updates. When you explicitly confirm a one-click install or upgrade, downloads the matching release archive and `checksums.txt` from GitHub Releases and verifies its SHA-256 hash before installation.
2. **User-initiated documentation generation or chat:** Invokes your configured local CLI (`rwiki`, `codex`, `claude`, `opencode`, `omp`, `agy`, `cursor`) or your configured Direct API endpoint using credentials you provide locally. API keys are never sent to `edynasty`.
3. **User-initiated Git / GitHub publishing:** Runs Git push or GitHub Pages / GitHub Wiki sync only when you explicitly trigger or enable sync for a specific repository.

## 3. Data Retention & Deletion

All plugin data stays on your local machine. You can delete all plugin state at any time by uninstalling the plugin in Codex Desktop and removing `~/.config/codex-repowiki/` (and any `.rwiki/` directories inside your repositories).

## 4. Contact

For privacy questions or security reports, open an issue at:
https://github.com/edynasty/codex-plugin-repowiki/issues
