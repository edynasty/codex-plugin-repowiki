# codex-plugin-repowiki

[中文文档](./README.zh-CN.md)

**RepoWiki** integration for **Codex Desktop** (`ChatGPT.app` / `Codex.app` on macOS and Windows).

It embeds the full [RepoWiki (`rwiki`)](https://github.com/edynasty/RepoWiki) knowledge base browser, resizable **Wiki Assistant**, **Analytics & Telemetry Dashboard**, **Auto-Update Trigger History**, **Zero-Click GitHub Pages Static Wiki & GitHub Wiki Sync**, search, custom generation prompts, bilingual wikis, composite workspaces, and export engine directly inside Codex Desktop via:

1. **Native Codex Plugin Mode (Recommended, v0.2+, zero CDP):** Built on OpenAI's official [`@openai/mcp-extensions`](https://developers.openai.com/plugins/build/extensions) (`stdio` MCP server + MCP App UI). Mounts natively in Codex Desktop's **global sidebar**, **conversation thread side panel**, **composer `@` mentions**, and **native plugin settings** — no `--remote-debugging-port`, no DOM injection, no background HTTP daemon.
2. **Browser Mode (`codex-repowiki browser`, zero CDP):** Opens the full RepoWiki web UI in your default browser with all `~/.codex` projects pre-loaded.
3. **Legacy CDP Mode (`codex-repowiki start`):** Non-invasive adaptive CDP docking (`iframe` / `shadow-binding` / `browser-fallback`) for older Codex Desktop builds without MCP Extensions support.

![RepoWiki inside Codex Desktop](./assets/screenshot-wiki.png)

## Highlights

- **Official Codex Plugin (`@openai/mcp-extensions`):**
  - **Sidebar global app (`repowiki.browse`):** Open RepoWiki natively from Codex Desktop's sidebar (`ui://repowiki/global-v1`).
  - **Thread side panel (`repowiki.panel`):** Keep repository docs open alongside any active coding conversation (`ui://repowiki/thread-v1`).
  - **Composer `@` mentions:** Type `@` in the Codex composer to search and attach local RepoWiki entries (`mcp://repowiki/entry/...`) directly into your prompt context.
  - **Model-callable read-only tools:** `repowiki.overview`, `repowiki.search`, and `repowiki.read` let Codex look up `.rwiki` architecture knowledge directly.
  - **Native plugin settings:** Configure `rwikiPath`, `concurrency`, and opt-in `AGENTS.md` citation directly in Codex's Plugin Settings UI.
  - **Zero-dependency plugin bundle:** Ships pre-bundled `plugin/dist/server.js` + single-file `plugin/dist/app.html`, so `codex plugin add` works immediately with zero `npm install` or build step.
- **Resizable Wiki Assistant with Reviewable Diff Tools (v0.3.1):** Open the right-side **Wiki Assistant** drawer (draggable splitter + expand toggle) to ask questions or edit documentation. Works with both **Codex CLI** (`codex exec -s read-only --output-schema`) and **Direct API** tool-calling, displaying tool traces and reviewable line-level Diff cards (`Confirm Edits` mode with 1-click Apply, Discard, and Undo).
- **Analytics & Telemetry Dashboard:** Built-in inline **Stats** panel tracking document/character/Mermaid/citation counts, file coverage, prompt/cached/output/reasoning tokens, cache hit rate, throughput (`tok/s`, `docs/h`, `chars/m`), and per-model & reasoning effort metrics.
- **Generic Git Wiki Sync, Conflict Resolver & Unified Push History (v0.4.0):** Dual-mode `git-branch` and `in-repo` sync UI (`GitSyncModal`), branch preview banner, sync commit history (`WikiSyncHistoryModal`), conflict resolution (`WikiConflictModal`), and unified push history across GitHub Pages, GitHub Wiki, and Generic Git Sync (manual, `auto-job`, `auto-hook`, `auto-sync`).
- **Chat-Style Run Logs & Catalog Evolution (v0.4.0):** Structured chat-style run timeline (`WikiRunLogsPanel`) with collapsible tool calls, worker filter pills, token/cache telemetry, historical run switching, raw log copy, and server-timezone timestamps (`serverUtcOffsetMinutes`), plus incremental catalog evolution UI, FIFO single-entry generation queue, managed `rwiki` config auto-sync, and RepoWiki `v0.4.0` pairing.
- **Zero-Click GitHub Pages Publisher & GitHub Wiki Sync (v0.3.3):** One-click **Manual Push** buttons in the top toolbar, Overview publish bar (with clickable live Pages URL), and Lobby project cards. Renders a standalone searchable static Wiki site (`⌘K` search, light/dark themes, Mermaid diagrams, GitHub source line links), pushes `gh-pages`, auto-enables GitHub Pages via `gh api`, and supports automatic publishing after both manual UI jobs and background Git hook auto-updates (`rwiki hook auto-update`), plus GitHub Actions workflow installers.
- **Auto-Update Trigger History & Workspace Ignore:** Inspect Git hook event journals (`post-commit`, `post-merge`, `post-checkout`), background auto-update runs, and `auto.log`, or trigger a manual test run. Ignore workspaces from any Lobby card or **More Actions** (and restore anytime from the **Ignored** tab).
- **Custom Generation Prompts, Fast `--no-drift` Reads & Antigravity (`agy`) Support:** Customize generation prompts per project and language right on the Overview screen (`--prompt-file`), read pages faster with embedded `sources`, and configure Codex, Direct API, or local agent CLIs (`codex`, `claude`, `opencode`, `omp`, `agy`, `cursor`) including Antigravity account/model/reasoning selection.
- **Automatic Codex discovery (read-only):** Reads `~/.codex/state_*.sqlite`, `~/.codex/config.toml`, and `~/.codex/models_cache.json` without mutating Codex state.
- **Opt-in Agent Citation (`~/.codex/AGENTS.md`):** Off by default. When explicitly enabled in Settings, backs up `~/.codex/AGENTS.md` once and manages a cleanly delimited `<!-- repowiki:begin --> ... <!-- repowiki:end -->` section.

## Quick Install (Recommended — Native Codex Plugin, Zero CDP)

Requires **Codex CLI** + **Codex Desktop `26.1204+`** and **Node.js >= 20**.

```bash
codex plugin marketplace add edynasty/codex-plugin-repowiki --ref main --sparse plugin --sparse .agents
codex plugin add repowiki@repowiki
```

To build a validated `.zip` package ready for the OpenAI Codex Plugin Directory (`developers.openai.com/plugins`), run `npm run package:codex` — see [docs/CODEX_SUBMISSION.md](./docs/CODEX_SUBMISSION.md).

Or via `npx` (runs the two commands above automatically):

```bash
npx codex-plugin-repowiki install-plugin
```

Verify installation:

```bash
codex plugin list
codex mcp list
```

To upgrade later:

```bash
codex plugin marketplace upgrade repowiki
codex plugin remove repowiki@repowiki && codex plugin add repowiki@repowiki
```

## Quick Install with an AI Agent

Paste the prompt below into **Codex**, **Claude Code**, **Cursor**, **Antigravity**, or any terminal-capable coding agent to install and verify `codex-plugin-repowiki` automatically:

````markdown
Install and set up `codex-plugin-repowiki` on my machine:

1. Check Node.js (`node -v`). It requires Node.js >= 20 (22.5+ / 24+ recommended). If the default `node` is older, check `nvm` / `mise` / `fnm` / Homebrew for a Node >= 20 binary and make sure it is available.
2. Check if the `codex` CLI supports native plugins (`codex plugin --help`):
   - **Recommended (Native Codex Plugin, zero CDP):**
     1. Run `codex plugin marketplace add edynasty/codex-plugin-repowiki`
     2. Run `codex plugin add repowiki@repowiki`
     3. Verify with `codex plugin list` and `codex mcp list` that `repowiki@repowiki` is `installed, enabled`.
   - **Fallback (if `codex plugin` is unavailable on an older Codex version):**
     1. Install the CLI globally: `npm install -g codex-plugin-repowiki` (or `npm install -g github:edynasty/codex-plugin-repowiki`).
     2. Run `codex-repowiki doctor` and ask me whether to launch Browser Mode (`codex-repowiki browser`, zero CDP) or Legacy CDP Mode (`codex-repowiki start`). Do NOT force-kill my running Codex/ChatGPT app without asking first.
3. Check if the `rwiki` CLI is installed (`which rwiki` or `~/go/bin/rwiki`). If missing and `go` is installed, ask me whether to install it via `go install github.com/edynasty/RepoWiki/cmd/rwiki@latest` (or note it can also be installed inside RepoWiki Settings).
4. Summarize the installation status and remind me I can open RepoWiki natively from the Codex Desktop sidebar, thread side panel, or composer `@` mentions.
````

## Requirements

- **Node.js >= 20.0.0** (Node 22.5+ / 24+ recommended for built-in `node:sqlite`)
- **Codex Desktop `26.1204+`** for Native Codex Plugin Mode (older builds can use Browser Mode or Legacy CDP Mode)
- **rwiki CLI** (optional on install; can be installed or configured directly from RepoWiki Settings)

## Browser Mode & Legacy CDP Mode (CLI)

If you prefer running RepoWiki in a browser tab or are using an older Codex Desktop build without MCP Extensions support, install the CLI:

```bash
npm install -g codex-plugin-repowiki
# or run directly via npx:
npx codex-plugin-repowiki browser
```

| Command | Description |
| --- | --- |
| `codex-repowiki install-plugin [--source <path\|url>]` | Install native Codex Desktop plugin via `codex plugin` (recommended, zero CDP) |
| `codex-repowiki browser` | Start local daemon and open RepoWiki in your default browser (zero CDP) |
| `codex-repowiki doctor` | Print environment diagnostics (Node.js, Codex app, `rwiki`, `~/.codex` projects) |
| `codex-repowiki start` | Legacy CDP: launch or attach to Codex Desktop with docked RepoWiki |
| `codex-repowiki attach` | Legacy CDP: attach to an already running CDP-enabled Codex instance |
| `codex-repowiki status` | Show daemon PID, port, CDP attachment status, and Browser URL |
| `codex-repowiki stop` | Stop ONLY the RepoWiki daemon (never closes Codex) |
| `codex-repowiki install-launcher` | Legacy CDP (macOS): create `~/Applications/Codex with RepoWiki.app` |

### Legacy CDP Options

- `--app-path <path>` (or `CODEX_APP_PATH`): Override the detected `Codex.app`, `ChatGPT.app`, or `Codex.exe` path.
- `--cdp-port <port>`: Local CDP port (default: `19222`).
- `--inject-mode <auto|iframe|shadow|browser>`: Override automatic CSP-based mode selection.
- `--on-running <browser|restart|fail>`: Policy when Codex is already running without CDP (`browser` = non-destructive fallback, `restart` = graceful OS quit then relaunch, `fail` = exit non-zero).
- `--foreground` / `--keep-alive`: Daemon lifecycle controls.

## Security & Local Architecture

- **Native Plugin Mode (recommended):** Communicates exclusively over local `stdio` JSON-RPC between Codex Desktop and `node ./dist/server.js`. Opens **no network ports**, **no CDP debugging socket**, and requires **no CSP bypass** (strict empty CSP sandbox with `zod` JIT-less parsing).
- **Browser / Legacy CDP Mode:** The optional HTTP daemon binds strictly to `127.0.0.1` on an ephemeral port, enforces a per-session 32-byte random Bearer token, and validates exact `Host` and `Origin` headers.
- **v0.3.1 Security Hardening:** Enforces strict Git remote URL / branch argument validation against option injection, symlink confinement checks (`assertConfinedNoSymlinkPath` / `assertNoSymlinkParentsUnder`) on all knowledge reads/writes/deletes and static site output, `http://`/`https://` protocol checks for external links and Direct API endpoints, and secret redaction on upstream error messages.
- Local config files (`settings.json`, `runtime.json`) are stored with `0600` permissions in `~/.config/codex-repowiki/` (or `%APPDATA%\codex-repowiki\`). Optional API keys are never written to `~/.config/rwiki/config.yaml` or logs.

## Development

```bash
npm install
npm run typecheck
npm run build      # builds CLI, web UI, shadow UI, and self-contained plugin/dist/*
npm test
```

Test your local checkout directly in Codex Desktop:

```bash
node dist/cli.js install-plugin
```

## Related Links

- [RepoWiki (`edynasty/RepoWiki`)](https://github.com/edynasty/RepoWiki) — The local-first Go knowledge engine behind `rwiki`
- [RepoWiki for Paseo (`edynasty/paseo-plugin-repowiki`)](https://github.com/edynasty/paseo-plugin-repowiki) — Official Paseo plugin sharing the same RepoWiki UI and workflows
- [OpenAI MCP Extensions Documentation](https://developers.openai.com/plugins/build/extensions) — Official spec for Codex Desktop native plugins

## License

[MIT](./LICENSE)
