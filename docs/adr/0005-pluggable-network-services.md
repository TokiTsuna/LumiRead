# 0005. 联网能力插件化架构

> **状态：已接受 (Accepted)**

## Context

LumiRead 默认离线、零遥测，Electron 以严格沙箱提供本地能力，首屏与主进程受构建预算约束。翻译、外部朗读、笔记推送和远程书源需要访问用户选定的服务。接入这些能力需要明确谁能外连、哪些数据可以发送，以及停用后如何保留本地阅读能力。

## Decision

1. **采用两类插件。** (A) 内置可插拔模块（First-party Built-in）经仓库审查，随 `app.asar` 打包，由宿主通过静态可枚举的动态 `import()` 按需加载。(B) 声明式外部配置包只接受无可执行代码的 JSON/YAML，由主进程用 Zod 严格校验，再交给内置适配器执行。两类插件均受主进程门禁、现有首屏和主进程预算约束。
2. **拒绝 (C) 外部第三方动态 JS 插件。** [Fuse 打包脚本](../../scripts/apply-electron-fuses.mjs) 设置并校验 `OnlyLoadAppFromAsar: true`，Electron 只从 `app.asar` 查找应用入口。该 Fuse 的保护范围是应用入口查找，主进程自行加载外部 JS 会绕开这条发布信任边界。生产桌面和 Web 的 `script-src 'self'` 约束页面脚本来源，禁止通过扩大脚本来源、注入 Blob 脚本或启用 `eval` 动态执行导入代码。主窗口的 `sandbox: true`、`contextIsolation: true` 和 `nodeIntegration: false` 隔离渲染进程与 Node.js/preload，页面内第三方脚本仍会处于同一应用页面的信任域。Electron `utilityProcess.fork` 启动启用 Node.js 的进程，默认继承环境变量，Node.js 文件及网络权限也不受渲染进程 CSP 或 preload 能力表限制。进程分离能隔离故障，无法满足不可信代码的权限隔离要求。[Electron Fuses](https://www.electronjs.org/docs/latest/tutorial/fuses#onlyloadappfromasar) · [Electron utilityProcess](https://www.electronjs.org/docs/latest/api/utility-process)
3. **主进程是权限单一事实源（SSOT）。** 总开关、版本化免责声明、插件授权和非敏感配置统一存于 `userData/plugins-policy.json`。主进程串行校验并以同目录临时文件（`0o600`）原子替换，Windows 同时依赖用户目录 ACL。五级硬门禁依次为可信 IPC 与用户操作、全局开关与当前免责声明、插件启用与能力授权、出站数据与逐跳目的地策略、受控传输与响应预算。preload 在受限操作入口检查 `navigator.userActivation.isActive`。启用、确认与发起操作按各自业务意图走原子复合 IPC，主进程按同一政策版本核验，拒绝任一级缺失、失效或无法验证的请求。桌面默认 Session 通过 `webRequest.onBeforeRequest` 兜底拦截渲染进程直接联网。
4. **四层持久化隔离。** L1 为 `userData/plugins-policy.json`。L2 为 `userData/service-secrets.enc`，主进程使用 `safeStorage` 保存按插件、凭证命名空间和规范化 Origin 绑定的密文（Origin-Pinned）。全平台无法确认硬件保护或安全存储不可用时，拒绝落盘，凭证只驻主进程内存。严禁复用 [`sourceFiles.ts`](../../electron/sourceFiles.ts) 的非 Windows 明文回退。L3 为既有 `lumiread_database` 及其本地来源引用，P0/P1 不改变 v3 Schema。L4 为独立、按需打开的 `lumiread_plugins_db` 和 `userData/plugin-cache/<pluginId>/`。插件权限、配置、凭证和缓存均不得写入 `ReaderSettings`、`LumiReadDB` 或 `libraryBackupSchema`。用户主动收入书架的书籍和批注沿用核心存储，插件停用与清理无权删除它们。
5. **联网插件仅在 Electron 桌面端可用。** Web 模式（`npm run dev:web`）沿用 [`index.html`](../../index.html) CSP，展示只读降级说明，保留本地阅读与「数据与备份」导出。项目不提供官方 CORS 代理。既有「软件更新」独立授权通道继续由自己的配置控制，插件策略不得授权、调用或替代该通道。
6. **冻结反模式与非目标。** 本架构不接入自建同步后端、本地 Embedding、逆向 Edge TTS、分页模式下全章原地双语 DOM 注入、通过 HTTP Range 直接阅读未落盘的 EPUB、Google Fonts CDN 或无签名静默自更新。

本 ADR 与 [ADR-0002](0002-domain-segmented-reader-architecture.md)、[ADR-0003](0003-local-sources-and-lazy-epub-sessions.md) 和 [ADR-0004](0004-electron-asset-protocol-and-disk-sessions.md) 均无冲突。保留独立的 `MarkdownViewer` 和 `EpubViewer`，共享能力留在纯函数与宿主桥接层。远程书籍先完整落盘，经现有本地授权和导入路径进入书架，遵守 Vault、来源凭证及磁盘 EPUB 会话边界。

## Consequences

默认启动和本地阅读无需加载联网适配器、打开插件数据库或发起插件请求。维护者可通过内置适配器扩充服务，用户可审查声明式连接配置并撤销授权。新增服务需要承担逐跳网络校验、凭证隔离、取消和审计的实现与验证成本。Portable 跨机后无法解密的凭证需重新录入，已导入书架的本地内容可独立于插件继续使用。

实现契约、交互和验收门禁见 [联网能力插件设计规范](../plugin-architecture.md)。
