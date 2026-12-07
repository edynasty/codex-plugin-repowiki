# codex-plugin-repowiki

[English](./README.md)

面向 **Codex Desktop**（macOS 的 `Codex.app` / 合并版 `ChatGPT.app` 以及 Windows 客户端）的 **RepoWiki** 独立插件。

通过**无侵入自适应 CDP 注入**将完整的 [RepoWiki (`rwiki`)](https://github.com/edynasty/RepoWiki) 知识库浏览、搜索、生成/更新、双语 Wiki、复合空间与导出能力原生停靠进 Codex 桌面端右侧主内容区；当某版本禁用调试端口或 CSP 禁止内嵌时，自动降级到 **浏览器兜底模式**。

![RepoWiki 停靠在 Codex Desktop 右侧主内容区](./assets/screenshot-wiki.png)

## 核心特性

- **原生右侧主内容区停靠：** 在 Codex 最左侧图标栏注入与原生一致的书本图标，打开后直接停靠在侧边栏右侧主内容区（通过 `ResizeObserver` 实时跟随侧边栏折叠、展开与拖拽宽度）。
- **零二进制修改：** 绝不修改 `app.asar`、应用签名或 Electron CSP（永不调用 `Page.setBypassCSP` 或拦截改写响应头）。
- **三层自适应渲染：**
  1. **`iframe`（首选）：** 当渲染器 CSP 允许嵌入 `http://127.0.0.1:<port>` 时，直接在右侧主内容区以内嵌方式展示完整 RepoWiki 页面。
  2. **`shadow-binding`（CDP 绑定）：** 当 `frame-src` / `connect-src` 禁止本地请求（合并版 `ChatGPT.app` 默认策略）但允许内联样式时，自动切换为 Shadow DOM + `Runtime.addBinding` 双向通信。
  3. **`browser-fallback`（浏览器兜底）：** 当 CSP 同时禁用内嵌与内联样式，或 Codex 无法开启 CDP 时，自动打开本地浏览器页面并预加载全部 Codex 项目。
- **自动发现 Codex 项目（默认只读）：** 读取 `~/.codex/state_*.sqlite`、`~/.codex/config.toml` 与 `~/.codex/models_cache.json`，启动时不改动任何 Codex 本地文件。
- **默认无破坏运行：** 若 Codex 已启动但未开启调试端口，默认走浏览器兜底而不强杀正在运行的会话；`codex-repowiki stop` 仅停止 RepoWiki 后台守护进程，绝不关闭 Codex。
- **可选的 `~/.codex/AGENTS.md` 引用注入：** 默认关闭（严格 opt-in）。在设置页手动开启后，会先自动备份原文件，并仅维护 `<!-- repowiki:begin --> ... <!-- repowiki:end -->` 标记区块，关闭时干净移除。

## 让 AI Agent 一键安装（复制即用提示词）

将下面这段提示词直接发送给 **Codex**、**Claude Code**、**Cursor**、**Antigravity** 或任意可执行终端命令的 Coding Agent，即可自动完成检测、安装与启动：

````markdown
请帮我在本机安装并配置 `codex-plugin-repowiki`：

1. 检查 Node.js 版本（`node -v`），要求 Node.js >= 20（推荐 22.5+ / 24+）。如果系统默认 `node` 版本偏低，先检查 `nvm` / `mise` / `fnm` / Homebrew 中是否已有 Node >= 20 并使用它。
2. 全局安装 CLI：
   - 优先执行 `npm install -g codex-plugin-repowiki`；
   - 如果 npm 尚未发布或下载失败，改用 GitHub 源码直接安装：`npm install -g github:edynasty/codex-plugin-repowiki`。
3. 运行 `codex-repowiki doctor` 检查环境（Codex/ChatGPT 客户端路径、`~/.codex` 项目数量、`rwiki` CLI 状态）：
   - 如果缺少 `rwiki` 且本机有 Go 环境，询问我是否执行 `go install github.com/edynasty/RepoWiki/cmd/rwiki@latest` 安装（或提示我也可以稍后在 RepoWiki 设置页一键安装）。
4. 如果是 macOS，运行 `codex-repowiki install-launcher` 生成 `~/Applications/Codex with RepoWiki.app`，方便日后直接从聚焦搜索或 Dock 启动。
5. 安全启动：
   - 不要在未询问我的情况下强杀或重启我正在运行的 Codex/ChatGPT 客户端。
   - 如果客户端未运行，或 19222 CDP 端口已经开启，直接运行 `codex-repowiki start`。
   - 如果客户端已运行但未开 CDP 端口，先询问我是执行 `codex-repowiki start --on-running=restart`（优雅重启并开启 CDP）还是 `codex-repowiki browser`（零 CDP 浏览器模式）。
6. 运行 `codex-repowiki status` 确认守护进程与注入状态，最后告诉我结果，并提醒我可以通过最左侧图标栏的书本图标或快捷键 `Cmd+Shift+W`（Windows 为 `Ctrl+Shift+W`）打开 RepoWiki。
````

## 环境要求

- **Node.js >= 20.0.0**（推荐 Node 22.5+ / 24+，内置 `node:sqlite`）
- **rwiki CLI**（可选；也可在 RepoWiki 设置界面中一键安装或手动指定路径）

## 手动安装

从 npm 安装：

```bash
npm install -g codex-plugin-repowiki
```

或直接从 GitHub 安装：

```bash
npm install -g github:edynasty/codex-plugin-repowiki
```

或使用 `npx` 免全局安装运行：

```bash
npx codex-plugin-repowiki start
```

## 快速开始

```bash
# 1. 环境体检（检测 Codex/ChatGPT 客户端路径、~/.codex 项目数、rwiki CLI 状态）
codex-repowiki doctor

# 2. 启动或附着 Codex Desktop 并注入 RepoWiki
codex-repowiki start

# 3. 若 Codex/ChatGPT 已在运行但未开启 CDP，需要优雅重启并自动注入：
codex-repowiki start --on-running=restart

# 4. 不想开启 CDP 调试端口？直接使用纯浏览器模式：
codex-repowiki browser

# 5. macOS 快捷启动器（生成 ~/Applications/Codex with RepoWiki.app，支持 Spotlight / Dock 点击启动）
codex-repowiki install-launcher
```

在 Codex 桌面端内：
- 点击最左侧图标栏中的 **书本图标**（未识别到图标栏时自动回退到侧边栏或左下角悬浮按钮）。
- 快捷键 **`Cmd+Shift+W`**（macOS）或 **`Ctrl+Shift+W`**（Windows/Linux）快速打开/关闭 RepoWiki。
- 按 **`Escape`** 或点击左侧栏中的会话/导航项自动收起 RepoWiki（拖拽侧边栏宽度分隔线不会误关闭）。

## CLI 命令说明

| 命令 | 说明 |
| --- | --- |
| `codex-repowiki start` | 启动/复用后台服务并拉起或附着 Codex Desktop（默认命令） |
| `codex-repowiki attach` | 附着到已开启 CDP 端口的 Codex 实例 |
| `codex-repowiki browser` | 启动后台服务并在系统默认浏览器中打开 RepoWiki（零 CDP） |
| `codex-repowiki status` | 查看守护进程 PID、端口、CDP 注入模式及浏览器访问地址 |
| `codex-repowiki stop` | 仅停止 RepoWiki 后台守护进程（绝不关闭 Codex） |
| `codex-repowiki doctor` | 诊断 Node.js、Codex 路径、`rwiki` 与 `~/.codex` 项目状态 |
| `codex-repowiki install-launcher` | 在 macOS 生成 `~/Applications/Codex with RepoWiki.app` 启动器 |

### 常用参数

- `--app-path <path>`（或环境变量 `CODEX_APP_PATH`）：手动指定 `Codex.app`、`ChatGPT.app` 或 `Codex.exe` 路径。
- `--cdp-port <port>`：本地 CDP 调试端口（默认 `19222`）。
- `--inject-mode <auto|iframe|shadow|browser>`：强制指定渲染模式（默认 `auto` 自动探测）。
- `--on-running <browser|restart|fail>`：当 Codex 已运行但未开 CDP 时的处理策略（`browser` = 浏览器兜底，`restart` = 优雅退出后重启开启 CDP，`fail` = 直接非零退出）。
- `--foreground`：前台运行守护进程以便查看日志。
- `--keep-alive`：Codex 退出后保持后台守护进程常驻。

## 客户端自动探测路径

- **macOS：** `/Applications/Codex.app`、`~/Applications/Codex.app`、`/Applications/ChatGPT.app`（校验 `CFBundleIdentifier === "com.openai.codex"`）、`~/Applications/ChatGPT.app`。
- **Windows：** `%LOCALAPPDATA%\Programs\Codex\Codex.exe`、`%LOCALAPPDATA%\Codex\Codex.exe`、`%LOCALAPPDATA%\Programs\ChatGPT\ChatGPT.exe`。
- 支持通过 `--app-path` 或 `CODEX_APP_PATH` 指定任意自定义路径。

## 安全模型与本地 CDP 说明

- 本地 HTTP 守护进程仅监听 `127.0.0.1` 临时端口，所有 `/api/*` 请求均强制校验 32 字节随机 Bearer Token 及精确 `Host` / `Origin`。
- 配置文件（`settings.json`、`runtime.json`）存放于 `~/.config/codex-repowiki/`（Windows 为 `%APPDATA%\codex-repowiki\`），权限为 `0600`；可选 API Key 绝不写入 `~/.config/rwiki/config.yaml` 或日志。
- **关于 `--remote-debugging-port` 的权衡：** 使用 CDP 注入会在本机 `127.0.0.1:<cdp-port>` 暴露 Chromium 调试端口，本机同用户权限下的其他进程均可访问该端口。如果你不希望为 Codex 开启本地调试端口，请直接使用 `codex-repowiki browser`，无需任何调试参数即可享受完整的 RepoWiki 功能。

## 本地开发

```bash
npm install
npm run typecheck
npm run build
npm test
```

## 相关项目

- [RepoWiki (`edynasty/RepoWiki`)](https://github.com/edynasty/RepoWiki) — 底层本地优先 Go 知识引擎（`rwiki`）
- [RepoWiki for Paseo (`edynasty/paseo-plugin-repowiki`)](https://github.com/edynasty/paseo-plugin-repowiki) — 共享同款 RepoWiki 界面的 Paseo 官方插件

## 开源协议

[MIT](./LICENSE)
