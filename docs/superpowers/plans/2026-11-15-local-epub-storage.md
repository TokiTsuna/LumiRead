# Electron 本地文件存储与按需 EPUB 会话

## 设计

本次采用方案 B，保持双 Viewer 和 IndexedDB v3 的 store、索引及迁移规则。
`books` 仍存在完整记录，但可信本地来源超过 10 MiB 时只保存元数据、内容指纹、
`sourcePath` 和主进程签发的 `sourceToken`，不写入 `epubBlob` 或 `rawContent`。
浏览器来源、历史无凭证记录及小文件保留原来的离线副本。

主进程用安装目录之外的 `userData` 私钥对规范化文件路径签发 HMAC 凭证。
原生选择器、命令行和系统打开事件签发凭证；拖放经 preload 的 `webUtils.getPathForFile`
取得真实 File 的路径，再交给主进程处理。重新打开必须同时通过主窗口发送者、
绝对路径/扩展名/穿越检查和凭证验证。凭证不接受任意 renderer 路径，私钥不进入 renderer。
文件内容变化时拒绝把旧进度和批注套用到新文件；移动后重新选择同一内容会保留书籍身份。
文件丢失时保留书架并提示重新定位，小文件可提示后降级使用离线缓存。

EPUB 原生二进制直接进入 JSZip，移除解析前的 Uint8Array 内容复制、Blob 包装及 Blob 回读。
原生 SHA-256 在主进程已有 Buffer 上计算，避免 renderer 为指纹再次复制整本归档。
只有需要离线缓存的小文件/浏览器来源才建立持久化 Blob。运行时 `BookMetadata` 不持有书籍载荷。

`parseEpub` 的按需模式只建立 OPF/NAV/NCX、封面及 spine 索引。
`EpubResourceSession` 串行读取正文，最多持有当前章和一个待替换章；新章 DOM 提交后回收旧章资源。
索引中的 `htmlContent` 始终为空，当前章通过 `activeChapter` 提供给 Viewer，避免索引变成全书 HTML 缓存。
资源键使用 ZIP 完整路径，防止不同章节目录中的同名图片相互污染。

搜索和朗读逐章读取无资源正文，不创建图片 Blob。搜索保留原有结果上限和真实总数，
朗读保留文本预算及跨章队列；切章跳转等待正文就绪后再定位。
进度对未解压章节使用中央目录字节数作稳定估算，不为统计进度解压整本书。
中央目录大小只作进度估算/提前拒绝提示；安全预算始终检查实际解压 chunk。
同一 ZIP 条目重复读取只登记一次累计体积，但每次仍检查单条目实际字节上限。
预算超限会关闭会话、释放图片并阻止后续读取，不能降级成普通坏图或坏章节。

## 边界

本次未新增 EPUB 资源协议，也未让 renderer 按路径读取 ZIP 内外任意文件。
保留 `contextIsolation: true`、`sandbox: true`、`nodeIntegration: false`。
压缩归档本身仍由 renderer 的 JSZip 持有；Electron IPC 仍有一次结构化克隆。
本次收益来自移除冗余导入副本、避免大载荷持久化、按章释放解压资源，未声称实现磁盘流式 ZIP 或零拷贝 IPC。
以后可在同一会话接口下替换 Worker/主进程 ZIP 实现。

## 执行结果

- [x] 本地路径优先存储及 10 MiB 缓存阈值，无 v3 schema 升级。
- [x] 持久路径凭证、受控重新读取与原生拖放桥。
- [x] 按需章节、当前资源释放、关闭 ZIP 会话及异步过期保护。
- [x] 按需搜索、朗读和跨章跳转就绪处理。
- [x] 真实 IndexedDB、来源丢失/重新定位、实际解压预算与资源释放回归。

证据包括 `tests/services/storage.test.ts` 的 v3 本地引用用例、
`tests/hooks/useBookFileActions.integration.test.ts` 的本地大 EPUB 重开与丢失用例、
`tests/electron/sourceFiles.test.ts` 的路径凭证与重启用例、
`tests/services/epubSession.test.ts` 的按需读取、同名图片隔离及伪造解压长度用例，
以及 `tests/contexts/ReaderEpubSession.test.ts` 的完整 Provider 切章/搜索/跳转/换书用例。

四项本地门禁的实际执行结果见任务最终汇报。
