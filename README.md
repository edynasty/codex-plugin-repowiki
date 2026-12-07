# codex-plugin-repowiki

[中文文档](./README.zh-CN.md)

RepoWiki integration for **Codex Desktop** (`Codex.app` / unified `ChatGPT.app` on macOS, and Windows desktop builds).

It docks the full [RepoWiki (`rwiki`)](https://github.com/edynasty/RepoWiki) knowledge base browser, search, generation/update workflows, bilingual wikis, composite workspaces, and export engine right inside Codex Desktop's main content pane via **non-invasive adaptive CDP injection**, with automatic **Browser Fallback** whenever CDP or CSP prevents in-app embedding.

![RepoWiki docked inside Codex Desktop](./assets/screenshot-wiki.png)

## Highlights

- **Native docked right-pane UX:** Mounts a native book icon in Codex's far-left icon rail and docks RepoWiki into the right content pane beside the sidebar (dynamically tracking sidebar collapse, expand, and resize via `ResizeObserver`).
- **Zero binary patching:** Never touches `app.asar`, code signatures, or Electron CSP (`Page.setBypassCSP` is never called).
- **Adaptive 3-tier rendering:**
  1. **`iframe` (preferred):** Renders the local RepoWiki UI inside the docked right pane when renderer CSP permits framing `http://127.0.0.1:<port>`.
  2. **`shadow-binding`:** Automatically falls back to a Shadow DOM UI + `Runtime.addBinding` RPC bridge when `frame-src` / `connect-src` blocks localhost (default on unified `ChatGPT.app`) while inline styles are allowed.
  3. **`browser-fallback`:** Automatically opens RepoWiki in your default browser with all Codex projects pre-loaded if CSP blocks both or if CDP is unavailable.
- **Automatic Codex discovery (read-only):** Reads `~/.codex/state_*.sqlite`, `~/.codex/config.toml`, and `~/.codex/models_cache.json` without mutating Codex state.
- **Non-destructive by default:** If Codex is already running without `--remote-debugging-port`, defaults to Browser Fallback instead of killing your active session. `codex-repowiki stop` stops only the RepoWiki daemon and never closes Codex.
- **Opt-in Agent Citation (`~/.codex/AGENTS.md`):** Off by default. When explicitly enabled in Settings, backs up `~/.codex/AGENTS.md` once and manages a cleanly delimited `<!-- repowiki:begin --> ... <!-- repowiki:end -->` section.

## Quick Install with an AI Agent

Paste the prompt below into **Codex**, **Claude Code**, **Cursor**, **Antigravity**, or any terminal-capable coding agent to install, verify, and launch `codex-plugin-repowiki` automatically:

````markdown
Install and set up `codex-plugin-repowiki` on my machine:

1. Check Node.js (`node -v`). It requires Node.js >= 20 (22.5+ / 24+ recommended). If the default `node` is older, check `nvm` / `mise` / `fnm` / Homebrew for a Node >= 20 binary and use it.
2. Install the CLI globally:
   - Try `npm install -g codex-plugin-repowiki`.
   - If the package is not yet on npm, install directly from GitHub: `npm install -g github:edynasty/codex-plugin-repowiki`.
3. Run `codex-repowiki doctor` and inspect the output (detected Codex/ChatGPT Desktop app path, `~/.codex` projects, and `rwiki` CLI status).
   - If `rwiki` is missing and `go` is installed, offer to install it via `go install github.com/edynasty/RepoWiki/cmd/rwiki@latest` (or note it can be installed in RepoWiki Settings).
4. On macOS, run `codex-repowiki install-launcher` to create `~/Applications/Codex with RepoWiki.app` for Spotlight / Dock launching.
5. Start it safely:
   - Do NOT force-kill my running Codex/ChatGPT app without asking first.
   - If Codex/ChatGPT is not running (or already has CDP on port 19222), run `codex-repowiki start`.
   - If Codex/ChatGPT is already running without CDP, ask me whether to run `codex-repowiki start --on-running=restart` (graceful restart with CDP) or `codex-repowiki browser` (zero-CDP browser mode).
6. Run `codex-repowiki status` to verify the daemon and attachment mode, then summarize the result and remind me I can open RepoWiki via the left icon-rail book icon or `Cmd+Shift+W` (`Ctrl+Shift+W` on Windows).
````

## Requirements

- **Node.js >= 20.0.0** (Node 22.5+ / 24+ recommended for built-in `node:sqlite`)
- **rwiki CLI** (optional on install; can be installed or configured directly from RepoWiki Settings)

## Manual Installation

From npm:

```bash
npm install -g codex-plugin-repowiki
```

Or directly from GitHub:

```bash
npm install -g github:edynasty/codex-plugin-repowiki
```

Or run without global install via `npx`:

```bash
npx codex-plugin-repowiki start
```

## Quick Start

```bash
# 1. Diagnose detected Codex app, ~/.codex projects, and rwiki CLI
codex-repowiki doctor

# 2. Launch (or attach to) Codex Desktop with RepoWiki injected
codex-repowiki start

# 3. If Codex/ChatGPT is already running without CDP and you want graceful relaunch:
codex-repowiki start --on-running=restart

# 4. Prefer zero CDP / zero debug port? Run standalone Browser mode directly:
codex-repowiki browser

# 5. macOS Spotlight / Dock launcher (creates ~/Applications/Codex with RepoWiki.app)
codex-repowiki install-launcher
```

Inside Codex Desktop:
- Click the **Book icon** in the far-left icon rail (or bottom-left pill fallback).
- Press **`Cmd+Shift+W`** (macOS) or **`Ctrl+Shift+W`** (Windows/Linux) to toggle RepoWiki.
- Press **`Escape`** or click any conversation/navigation item in the left sidebar to dismiss RepoWiki.

## CLI Reference

| Command | Description |
| --- | --- |
| `codex-repowiki start` | Start/reuse daemon and launch or attach to Codex Desktop (default command) |
| `codex-repowiki attach` | Attach to an already running CDP-enabled Codex instance |
| `codex-repowiki browser` | Start daemon and open RepoWiki in your default browser (no CDP) |
| `codex-repowiki status` | Show daemon PID, port, CDP attachment status, and Browser URL |
| `codex-repowiki stop` | Stop ONLY the RepoWiki daemon (never closes Codex) |
| `codex-repowiki doctor` | Print environment diagnostics (Node.js, Codex app, `rwiki`, `~/.codex` projects) |
| `codex-repowiki install-launcher` | Install `~/Applications/Codex with RepoWiki.app` on macOS |

### Common Options

- `--app-path <path>` (or `CODEX_APP_PATH`): Override the detected `Codex.app`, `ChatGPT.app`, or `Codex.exe` path.
- `--cdp-port <port>`: Local CDP port (default: `19222`).
- `--inject-mode <auto|iframe|shadow|browser>`: Override automatic CSP-based mode selection.
- `--on-running <browser|restart|fail>`: Policy when Codex is already running without CDP (`browser` = non-destructive fallback, `restart` = graceful OS quit then relaunch, `fail` = exit non-zero).
- `--foreground`: Run daemon in foreground for debugging instead of detaching.
- `--keep-alive`: Keep daemon resident after Codex exits.

## Supported App Paths

- **macOS:** `/Applications/Codex.app`, `~/Applications/Codex.app`, `/Applications/ChatGPT.app` (verified `CFBundleIdentifier === "com.openai.codex"`), `~/Applications/ChatGPT.app`.
- **Windows:** `%LOCALAPPDATA%\Programs\Codex\Codex.exe`, `%LOCALAPPDATA%\Codex\Codex.exe`, `%LOCALAPPDATA%\Programs\ChatGPT\ChatGPT.exe`.
- Any custom path via `--app-path` or `CODEX_APP_PATH`.

## Security & Local CDP Tradeoff

- The RepoWiki HTTP daemon binds strictly to `127.0.0.1` on an ephemeral port, requires a per-session 32-byte random Bearer token, and validates exact `Host` and `Origin` headers.
- Local config files (`settings.json`, `runtime.json`) are stored with `0600` permissions in `~/.config/codex-repowiki/` (or `%APPDATA%\codex-repowiki\`). Optional API keys are never written to `~/.config/rwiki/config.yaml` or daemon logs.
- **About `--remote-debugging-port`:** Launching Codex with CDP opens a local Chromium debugging socket on `127.0.0.1:<cdp-port>`, which any local process running under your OS user account can inspect. If you prefer not to expose a local debugging port on Codex Desktop, use `codex-repowiki browser` instead — it provides the exact same RepoWiki experience in your browser without touching Codex's flags.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

## Related Links

- [RepoWiki (`edynasty/RepoWiki`)](https://github.com/edynasty/RepoWiki) — The local-first Go knowledge engine behind `rwiki`
- [RepoWiki for Paseo (`edynasty/paseo-plugin-repowiki`)](https://github.com/edynasty/paseo-plugin-repowiki) — Official Paseo plugin sharing the same RepoWiki UI and workflows

## License

[MIT](./LICENSE)
