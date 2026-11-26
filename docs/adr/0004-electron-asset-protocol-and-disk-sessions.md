# 0004. Electron 本地资产协议与磁盘 EPUB 会话

> **状态：已接受 (Accepted)**

ADR-0003 的初版范围扩展到 Electron 主进程的磁盘 ZIP 和自定义协议。继续保留
`EpubResourceSession` v2、浏览器 Worker、v3 数据库兼容性和 `sandbox: true`。

只有系统文件关联、原生选择框、preload 捕获的真实拖放或已有来源凭证能授权打开本地书。
主进程签发随机能力 ID，最多保留两个会话以支持切换。渲染进程提交新书后撤销旧会话，
主帧导航、崩溃和窗口关闭撤销所有会话。会话撤销同时停止读取与文件监听。

`lumiread-asset://md/<sessionId>/<relPath>` 以已授权源文件的真实父目录为边界。
路径必须逐段解码并验证，拒绝绝对路径、穿越及边界外符号链接。仅允许限定大小的图片，
按白名单返回 MIME 并启用 nosniff，SVG 额外使用 CSP sandbox。相对 Markdown 跳转
走受主帧检查的 IPC，沿用同一目录边界。

`lumiread-asset://epub/<sessionId>/<entryPath>` 仅访问该磁盘 ZIP 的索引条目。
主进程随机读取 ZIP 目录并对流中的实际解压字节执行 64 MiB 单条目和 1 GiB 唯一累计
预算。渲染进程复用 EPUB 章节索引、OPF、导航、CSS 与净化逻辑。

浏览器文件、离线副本与旧书架记录继续走 Worker。凭证或来源不可用时沿用重新定位与
小文件离线回退。首次导入不超过 10 MiB 的 EPUB 时允许附带离线副本，阅读仍走磁盘。
较大的 EPUB 与从书架重开的本地 EPUB 只跨 IPC 传递会话、指纹和索引。首次打开和重开
按需随机读取 ZIP 目录，并以固定大小缓冲区顺序计算现有 SHA-256 指纹。
桌面页面通过响应头启用含 frame-ancestors 的 CSP，Web 通过 HTML meta 应用 CSP。

## 补充：Vault 根目录授权

单文件打开的资产与 Markdown 跳转边界继续严格限定为 `path.dirname(realPath)`。
`dialog:openFolder` 通过操作系统原生目录选择器授权 Vault，`vault:reopen` 仅接受由该授权
签发、与文件来源凭证域隔离的目录凭证。通过 Vault 打开的文件会话绑定
`assetRootDir = vault.realPath`。渲染进程先把 `../` 图片与 `.md` 链接按当前文档目录
规范化为 Vault 根相对路径，协议与 IPC 的逐段解码仍拒绝 `..`。主进程对候选路径及
`realpath` 结果执行 `isStrictlyInside` 检查，Vault 扫描不进入符号链接目录。
关闭 Vault、主帧导航、渲染进程崩溃和窗口关闭均撤销 Vault 会话并释放目录监听。
