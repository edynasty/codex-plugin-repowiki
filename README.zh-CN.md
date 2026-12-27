# codex-plugin-repowiki

[English](./README.md)

面向 **Codex Desktop**（macOS 的 `ChatGPT.app` / `Codex.app` 以及 Windows 客户端）的 **RepoWiki** 插件。

将完整的 [RepoWiki (`rwiki`)](https://github.com/edynasty/RepoWiki) 知识库浏览、可拖拽 **Wiki 助手**、**统计分析看板**、**自动更新触发记录**、**零点击 GitHub Pages 静态站点与 GitHub Wiki 同步**、搜索、自定义生成提示词、双语 Wiki、复合空间与导出能力原生集成进 Codex 桌面端，支持三种运行模式：

1. **官方原生 Codex 插件模式（推荐，v0.2+，零 CDP）：** 基于 OpenAI 官方 [`@openai/mcp-extensions`](https://developers.openai.com/plugins/build/extensions)（本地 `stdio` MCP Server + MCP App UI）。直接挂载到 Codex 桌面端的 **左侧全局侧边栏**、**会话右侧面板**、**输入框 `@` 引用** 以及 **原生插件设置页** —— 无需 `--remote-debugging-port`，无需 DOM 注入，无需常驻 HTTP 守护进程。
2. **浏览器模式（`codex-repowiki browser`，零 CDP）：** 直接在系统默认浏览器打开完整 RepoWiki 页面，并自动加载全部 `~/.codex` 项目。
3. **旧版 CDP 注入模式（`codex-repowiki start`）：** 面向尚未支持 MCP Extensions 的旧版 Codex 桌面端，提供无侵入自适应三层渲染（`iframe` / `shadow-binding` / `browser-fallback`）。

![RepoWiki 在 Codex Desktop 中运行](./assets/screenshot-wiki.png)

## 核心特性

- **官方原生插件（`@openai/mcp-extensions`）：**
  - **侧边栏全局页面（`repowiki.browse`）：** 从 Codex 桌面端侧边栏原生打开完整 RepoWiki 页面（`ui://repowiki/global-v1`）。
  - **会话侧边面板（`repowiki.panel`）：** 在任意编码对话旁直接展开对应仓库的 Wiki 知识库（`ui://repowiki/thread-v1`）。
  - **输入框 `@` 知识库引用：** 在 Codex 输入框输入 `@` 即可检索并引用本地 RepoWiki 词条（`mcp://repowiki/entry/...`）作为上下文。
  - **模型可调用只读工具：** 注册 `repowiki.overview`、`repowiki.search`、`repowiki.read`，让 Codex 直接查询 `.rwiki` 架构知识。
  - **原生插件设置页：** 在 Codex 设置面板中直接配置 `rwikiPath`、`concurrency` 及可选的 `AGENTS.md` 引用开关。
  - **零依赖单文件打包：** 仓库内置构建好的 `plugin/dist/server.js` 与单文件 `plugin/dist/app.html`，`codex plugin add` 安装后开箱即用，无需额外 `npm install` 或构建步骤。
- **可拖拽 Wiki 助手与可审查 Diff 卡片（v0.3.1）：** 右侧展开可拖拽宽度的 **Wiki 助手** 抽屉进行问答或文档修改，同时支持 **Codex CLI**（`codex exec -s read-only --output-schema`）与 **Direct API** 工具调用，展示工具调用轨迹与行级 Diff 修改提案卡片（支持确认模式一键应用、放弃与撤回）。
- **统计与遥测看板（Stats）：** 内置统计分析面板，展示文档/字符/Mermaid/代码引用规模、仓库覆盖率、Prompt/缓存/输出/推理 Token 构成、缓存命中率、生成吞吐速度以及分模型与推理强度明细。
- **通用 Git Wiki 同步、冲突解决与统一推送历史（v0.4.0）：** 新增双模式 `git-branch` / `in-repo` 同步界面（`GitSyncModal`）、分支预览横幅、同步提交历史（`WikiSyncHistoryModal`）与冲突解决器（`WikiConflictModal`），并在触发历史面板中统一记录 GitHub Pages、GitHub Wiki 与通用 Git 同步的推送记录（支持按目标与触发源筛选）。
- **对话式运行日志与目录渐进演化（v0.4.0）：** 重构运行日志为对话流面板（`WikiRunLogsPanel`），支持工具调用折叠、Worker 筛选、Token/缓存命中率底栏、历史运行切换、原始日志复制及服务器时间显示（`serverUtcOffsetMinutes`）；同时新增渐进目录演化 UI、单条目 FIFO 排队、受管 `rwiki` 配置自动同步并对齐 RepoWiki `v0.4.0`。
- **零点击 GitHub Pages 静态站点与 GitHub Wiki 同步（v0.3.3）：** 顶栏、Overview 发布条（含可点击线上地址）及 Lobby 项目卡片均提供一键手动推送。自动渲染响应式静态文档站（支持 `⌘K` 全文搜索、亮/暗主题、Mermaid 图表与 GitHub 源码行链接），推送 `gh-pages` 并通过 `gh api` 自动开启 GitHub Pages，同时支持手动生成/更新后及后台 Git Hook 自动更新（`rwiki hook auto-update`）后的自动发布/自动推送，并提供 GitHub Actions 工作流一键安装。
- **自动更新触发记录与忽略工作区：** 查看 Git Hook 触发流水（`post-commit` / `post-merge` / `post-checkout`）、后台自动更新历史及 `auto.log`，支持一键触发测试；支持在 Lobby 或“更多操作”中忽略指定工作区并随时在“已忽略”标签恢复。
- **自定义生成提示词、快速 `--no-drift` 阅读与 Antigravity（`agy`）账号支持：** 可按项目与语言自定义并持久化生成提示词（`--prompt-file`），阅读词条内嵌 `sources` 提速；统一配置 Codex、Direct API 及本地 Agent CLI（`codex`、`claude`、`opencode`、`omp`、`agy`、`cursor`），支持 Antigravity 账号、模型与推理强度选择。
- **自动发现 Codex 项目（默认只读）：** 读取 `~/.codex/state_*.sqlite`、`~/.codex/config.toml` 与 `~/.codex/models_cache.json`，不改动任何 Codex 本地状态。
- **可选的 `~/.codex/AGENTS.md` 引用注入：** 默认关闭（严格 opt-in）。手动开启后会先自动备份原文件，仅维护 `<!-- repowiki:begin --> ... <!-- repowiki:end -->` 标记区块，关闭时干净移除。

## 快速安装（推荐 —— 官方原生插件，零 CDP）

要求 **Codex CLI** + **Codex Desktop `26.1204+`** 以及 **Node.js >= 20**。

```bash
codex plugin marketplace add edynasty/codex-plugin-repowiki --ref main --sparse plugin --sparse .agents
codex plugin add repowiki@repowiki
```

如需打包上传至 OpenAI 官方插件目录（`developers.openai.com/plugins`），运行 `npm run package:codex` 生成并校验提交包，详见 [docs/CODEX_SUBMISSION.md](./docs/CODEX_SUBMISSION.md)。

或使用 `npx` 一键执行上述两步安装：

```bash
npx codex-plugin-repowiki install-plugin
```

验证安装状态：

```bash
codex plugin list
codex mcp list
```

后续升级到最新版：

```bash
codex plugin marketplace upgrade repowiki
codex plugin remove repowiki@repowiki && codex plugin add repowiki@repowiki
```

## 让 AI Agent 一键安装（复制即用提示词）

将下面这段提示词直接发送给 **Codex**、**Claude Code**、**Cursor**、**Antigravity** 或任意可执行终端命令的 Coding Agent，即可自动完成检测与安装：

````markdown
请帮我在本机安装并配置 `codex-plugin-repowiki`：

1. 检查 Node.js 版本（`node -v`），要求 Node.js >= 20（推荐 22.5+ / 24+）。如果系统默认 `node` 版本偏低，先检查 `nvm` / `mise` / `fnm` / Homebrew 中是否已有 Node >= 20 并确保可用。
2. 检查本机 `codex` CLI 是否支持原生插件（运行 `codex plugin --help`）：
   - **优先（官方原生 Codex 插件，零 CDP）：**
     1. 执行 `codex plugin marketplace add edynasty/codex-plugin-repowiki`
     2. 执行 `codex plugin add repowiki@repowiki`
     3. 运行 `codex plugin list` 和 `codex mcp list` 确认 `repowiki@repowiki` 为 `installed, enabled`。
   - **兜底（如果旧版 Codex 不支持 `codex plugin`）：**
     1. 全局安装 CLI：`npm install -g codex-plugin-repowiki`（或 `npm install -g github:edynasty/codex-plugin-repowiki`）。
     2. 运行 `codex-repowiki doctor` 检查环境，并询问我是启动零 CDP 浏览器模式（`codex-repowiki browser`）还是旧版 CDP 模式（`codex-repowiki start`）。不要在未询问我的情况下强杀或重启我正在运行的 Codex/ChatGPT 客户端。
3. 检查是否已安装 `rwiki` CLI（`which rwiki` 或 `~/go/bin/rwiki`）。如果缺少且本机有 Go 环境，询问我是否执行 `go install github.com/edynasty/RepoWiki/cmd/rwiki@latest` 安装（或提示我稍后可在 RepoWiki 设置页一键安装）。
4. 汇总安装结果，并提醒我可以在 Codex Desktop 左侧栏、会话侧边面板或输入框 `@` 中原生使用 RepoWiki。
````

## 环境要求

- **Node.js >= 20.0.0**（推荐 Node 22.5+ / 24+，内置 `node:sqlite`）
- **Codex Desktop `26.1204+`** 用于官方原生插件模式（旧版客户端可使用浏览器模式或旧版 CDP 模式）
- **rwiki CLI**（可选；也可在 RepoWiki 设置界面中一键安装或手动指定路径）

## 浏览器模式与旧版 CDP 模式（CLI）

如果你希望在独立浏览器标签页中使用，或正在使用尚未支持 MCP Extensions 的旧版 Codex 桌面端，可安装 CLI：

```bash
npm install -g codex-plugin-repowiki
# 或免全局安装直接运行：
npx codex-plugin-repowiki browser
```

| 命令 | 说明 |
| --- | --- |
| `codex-repowiki install-plugin [--source <path\|url>]` | 通过 `codex plugin` 安装官方原生 Codex 插件（推荐，零 CDP） |
| `codex-repowiki browser` | 启动本地服务并在系统默认浏览器中打开 RepoWiki（零 CDP） |
| `codex-repowiki doctor` | 诊断 Node.js、Codex 路径、`rwiki` 与 `~/.codex` 项目状态 |
| `codex-repowiki start` | 旧版 CDP：启动/附着 Codex Desktop 并注入 RepoWiki |
| `codex-repowiki attach` | 旧版 CDP：附着到已开启 CDP 端口的 Codex 实例 |
| `codex-repowiki status` | 查看守护进程 PID、端口、CDP 注入模式及浏览器访问地址 |
| `codex-repowiki stop` | 仅停止 RepoWiki 后台守护进程（绝不关闭 Codex） |
| `codex-repowiki install-launcher` | 旧版 CDP（macOS）：生成 `~/Applications/Codex with RepoWiki.app` 启动器 |

### 旧版 CDP 常用参数

- `--app-path <path>`（或环境变量 `CODEX_APP_PATH`）：手动指定 `Codex.app`、`ChatGPT.app` 或 `Codex.exe` 路径。
- `--cdp-port <port>`：本地 CDP 调试端口（默认 `19222`）。
- `--inject-mode <auto|iframe|shadow|browser>`：强制指定渲染模式（默认 `auto` 自动探测）。
- `--on-running <browser|restart|fail>`：当 Codex 已运行但未开 CDP 时的处理策略（`browser` / `restart` / `fail`）。
- `--foreground` / `--keep-alive`：守护进程生命周期控制。

## 安全模型与本地架构

- **原生插件模式（推荐）：** 仅通过本地 `stdio` JSON-RPC 与 Codex Desktop 通信，**不监听任何网络端口**、**无需开启 CDP 调试端口**、**不绕过任何 CSP**（iframe 运行在严格空 CSP 沙箱中，启用 `zod` JIT-less 模式）。
- **浏览器 / 旧版 CDP 模式：** 可选本地 HTTP 守护进程仅监听 `127.0.0.1` 临时端口，所有 `/api/*` 请求强制校验 32 字节随机 Bearer Token 及精确 `Host` / `Origin`。
- **v0.3.1 安全加固：** 严格校验 Git 远端地址与分支参数防止参数注入；所有知识库读写删除与静态站点输出均执行符号链接越界拦截（`assertConfinedNoSymlinkPath` / `assertNoSymlinkParentsUnder`）；外链与 Direct API 端点强制 `http://` / `https://` 协议校验，并在错误信息中脱敏密钥。
- 配置文件（`settings.json`、`runtime.json`）存放于 `~/.config/codex-repowiki/`（Windows 为 `%APPDATA%\codex-repowiki\`），权限为 `0600`；可选 API Key 绝不写入 `~/.config/rwiki/config.yaml` 或日志。

## 本地开发

```bash
npm install
npm run typecheck
npm run build      # 同时构建 CLI、Web UI、Shadow UI 与自包含 plugin/dist/*
npm test
```

直接从本地代码仓库安装到本机 Codex Desktop 进行调试：

```bash
node dist/cli.js install-plugin
```

## 相关项目

- [RepoWiki (`edynasty/RepoWiki`)](https://github.com/edynasty/RepoWiki) — 底层本地优先 Go 知识引擎（`rwiki`）
- [RepoWiki for Paseo (`edynasty/paseo-plugin-repowiki`)](https://github.com/edynasty/paseo-plugin-repowiki) — 共享同款 RepoWiki 界面的 Paseo 官方插件
- [OpenAI MCP Extensions 官方文档](https://developers.openai.com/plugins/build/extensions) — Codex Desktop 原生插件扩展规范

## 开源协议

[MIT](./LICENSE)
