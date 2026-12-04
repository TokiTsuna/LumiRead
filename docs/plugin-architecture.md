# LumiRead 联网能力插件设计规范

本文落实 [ADR-0005](adr/0005-pluggable-network-services.md)。现有文件链接标明实施接入点。`shared/pluginManifest.ts`、插件接口、IPC 与存储名均为实施契约。P0 实现内置模块及门禁基础，P1 在同一门禁后开放 Type B 导入。两个阶段都沿用现有核心存储 Schema。

## 1. 总体架构与设计原则

```mermaid
flowchart LR
  subgraph Renderer["Electron 渲染进程"]
    MD["MarkdownViewer"]
    EPUB["EpubViewer"]
    UI["设置工作台及扩展插槽"]
    Registry["pluginRegistry · 只读授权快照"]
    MD --> UI
    EPUB --> UI
    UI --> Registry
  end
  Registry --> Preload["preload · electronAPI · 用户操作检查"]
  Preload --> Main["主进程 · 五级门禁与受控网络桥"]
  Main --> L1["L1 · plugins-policy.json"]
  Main --> L2["L2 · service-secrets.enc 或主进程内存"]
  Main --> Net["lumiread-net-ephemeral · 逐跳守卫"]
  Net --> Provider["经批准的第三方或本机服务"]
  UI --> L3["L3 · 核心书架及已授权本地来源"]
  Registry --> L4["L4 · lumiread_plugins_db"]
  Main --> Disk["L4 · plugin-cache"]
  Web["Web 模式"] --> ReadOnly["只读说明与本地备份"]
```

- **Zero-Network-by-Default**。全局联网与所有联网插件默认关闭。启动、选区变化、翻页、导入本地配置及打开设置均不探测服务，不拉取模型清单或素材。无遥测、心跳或后台同步。软件更新有独立的授权配置，现有默认值 `autoCheckOnLaunch: false`。打开外部浏览器也不能作为插件数据外发的替代通道。[既有更新配置](../electron/updateStorage.ts)
- **Renderer Zero-Secret**。API Key、访问令牌等服务凭证只经过主进程控制的原生输入和凭证库。页面只接收凭证状态、非敏感配置、经过筛选的结果和错误码。插件无权调用读取凭证的 IPC。
- **免责不是免防**。同意只允许开始检查。出站内容、目的地址、凭证注入、响应预算和撤销在主进程逐次核验。
- **包体预算守卫**。仅轻量入口、IPC 类型和必要的拦截逻辑进入静态启动链。插件、解析器、设置面板、主进程适配器和 YAML 支持随应用交付，按需加载。第 7 章列出构建门禁。

## 2. 插件契约

### 2.1 共享清单与桥接数据

`shared/pluginManifest.ts` 的接口草案如下。类型跨端共享，主进程在解析 L1、Type B 包和 IPC 时做运行时校验。`pluginId` 使用宿主分配且不可变的实例 ID。`operationId` 只能引用清单中声明、主进程识别的操作。

```ts
export type PrivacyTier =
  'local-only' | 'local-loopback' | 'fixed-remote' | 'user-configured-remote';

export type PluginCapability =
  | 'selectionActions'
  | 'inspectorPanels'
  | 'commands'
  | 'headerMenu'
  | 'ttsBackends'
  | 'highlightPushTargets'
  | 'shelfImportActions'
  | 'remoteSources'
  | 'aboutActions';

export type EgressField =
  | 'selectionText'
  | 'ttsSegment'
  | 'highlightText'
  | 'annotationNote'
  | 'sourceQuery'
  | 'sourceItemId'
  | 'languageTag';

export type NetworkScope =
  | { readonly tier: 'local-only' }
  | { readonly tier: 'local-loopback'; readonly originConfigKey: string }
  | { readonly tier: 'fixed-remote'; readonly origins: readonly string[] }
  | { readonly tier: 'user-configured-remote'; readonly originConfigKey: string };

export type CredentialScope =
  | { readonly credentialNamespace: null; readonly credentialSlot: null }
  | { readonly credentialNamespace: string; readonly credentialSlot: string };

export interface PluginOperation {
  readonly id: string;
  readonly capability: PluginCapability;
  readonly dataEgress: readonly EgressField[];
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
}

export interface PluginManifest {
  readonly manifestVersion: 1;
  readonly pluginId: string;
  readonly displayName: string;
  readonly version: string;
  readonly networkScope: NetworkScope;
  readonly dataEgress: readonly EgressField[];
  readonly credentialNamespace: string | null;
  readonly maxResponseBytes: number;
  readonly requiredCapabilities: readonly PluginCapability[];
  readonly operations: readonly PluginOperation[];
}

export type PluginInput = Readonly<Partial<Record<EgressField, string>>>;
export type PluginCallError =
  | 'denied'
  | 'stale-policy'
  | 'credential-required'
  | 'invalid-input'
  | 'blocked-destination'
  | 'budget-exceeded'
  | 'invalid-response'
  | 'unavailable'
  | 'aborted';

export type PluginResult<T> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly code: PluginCallError };

export interface PluginSourceItem {
  readonly id: string;
  readonly title: string;
}

export type PluginResponse =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'audio'; readonly mime: string; readonly bytes: ArrayBuffer }
  | { readonly kind: 'sources'; readonly items: readonly PluginSourceItem[] }
  | { readonly kind: 'staged-book'; readonly receiptId: string }
  | { readonly kind: 'ack' };

export interface PluginRequest {
  readonly operationId: string;
  readonly input: PluginInput;
}
```

| 档位                     | 出站规则                                                                                                                                  |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `local-only`             | 无网络操作，`dataEgress` 为空、`credentialNamespace` 为 `null`、`maxResponseBytes` 为 `0`。不依赖联网总开关或免责声明。                   |
| `local-loopback`         | 仅用户确认的精确回环 Origin，允许显式端口。仅接受经规范化的回环 IP 字面量，拒绝回环以外的地址及跨 Origin 重定向。P0/P1 不开放局域网例外。 |
| `fixed-remote`           | 仅随受审内置适配器发布的精确 HTTPS Origin。                                                                                               |
| `user-configured-remote` | 只允许用户逐个确认的规范化 HTTPS Origin。重配必须重新授权，公共网络的 DNS 与地址限制继续生效。                                            |

Origin 以 URL 解析后的协议、主机、有效端口判等。动作清单的能力和外发字段必须分别是清单授权项的子集。`maxResponseBytes` 须为受平台硬上限约束的安全整数，操作预算只能收紧清单上限。每个操作由内置适配器绑定方法、路由、请求字段必填项、允许的凭证槽、响应类型与响应 Schema。渲染进程不能传 URL、Header、原始请求体或凭证槽。凭证槽的主进程记录采用 `CredentialScope`，其命名空间须与清单一致。跨端响应仅使用结构化克隆支持的值，返回文本按纯文本显示，远端媒体先通过格式与尺寸检查。

### 2.2 运行时模块与宿主

下列渲染进程接口为 Type A 使用。Type B 由内置适配器生成相同的贡献；配置包本身从不提供组件、回调或代码。`SettingsPanel` 只能委托宿主打开设置或原生凭证界面。

```ts
import type { ComponentType } from 'react';
import type {
  PluginCapability,
  PluginManifest,
  PluginRequest,
  PluginResponse,
  PluginResult,
} from '../../shared/pluginManifest';

export type PluginDisposer = () => void | Promise<void>;
export type PluginAvailability =
  'disabled' | 'consent-required' | 'credential-required' | 'available' | 'unsupported';

export interface PluginSettingsPanelProps {
  readonly availability: PluginAvailability;
  readonly credentialStatus: 'missing' | 'session-only' | 'stored' | 'locked';
  readonly config: Readonly<Record<string, string | number | boolean>>;
  readonly openCredentialDialog: (slotId: string) => Promise<PluginResult<void>>;
}

export interface PluginAction {
  readonly id: string;
  readonly label: string;
  readonly operationId: string;
}

export interface InspectorPanelProps {
  readonly result: PluginResponse | null;
}

export interface InspectorPanel {
  readonly id: string;
  readonly label: string;
  readonly Panel: ComponentType<InspectorPanelProps>;
}

export interface TtsBackend {
  readonly id: string;
  readonly label: string;
  readonly operationId: string;
}

export interface PluginSlots {
  readonly selectionActions: PluginAction;
  readonly inspectorPanels: InspectorPanel;
  readonly commands: PluginAction;
  readonly headerMenu: PluginAction;
  readonly ttsBackends: TtsBackend;
  readonly highlightPushTargets: PluginAction;
  readonly shelfImportActions: PluginAction;
  readonly remoteSources: PluginAction;
  readonly aboutActions: PluginAction;
}

export interface LumiPluginHost {
  readonly pluginId: string;
  readonly signal: AbortSignal;
  readonly disposables: {
    add(dispose: PluginDisposer): void;
  };
  readonly network: {
    request(request: PluginRequest, signal?: AbortSignal): Promise<PluginResult<PluginResponse>>;
  };
  register<K extends PluginCapability>(slot: K, item: PluginSlots[K]): PluginDisposer;
}

export interface LumiPluginModule {
  readonly manifest: PluginManifest;
  readonly SettingsPanel?: ComponentType<PluginSettingsPanelProps>;
  activate(host: LumiPluginHost): void | Promise<void>;
  deactivate(): void | Promise<void>;
}

export interface PluginRegistryEntry {
  readonly manifest: PluginManifest;
  readonly availability: PluginAvailability;
  readonly phase: 'inactive' | 'activating' | 'active' | 'stopping' | 'failed';
  readonly generation: number;
}

export interface RegisteredPluginSlot<K extends PluginCapability> {
  readonly pluginId: string;
  readonly generation: number;
  readonly item: PluginSlots[K];
}

export interface PluginRegistryState {
  readonly policyRevision: number | null;
  readonly plugins: readonly PluginRegistryEntry[];
  readonly slots: { readonly [K in PluginCapability]: readonly RegisteredPluginSlot<K>[] };
}
```

注册项以 `pluginId` 和贡献 ID 组合命名，按宿主确定的稳定次序展示。`network.request` 由宿主绑定实例及生命周期代次，`pluginId` 由主进程创建的绑定记录解析，不能由插件参数替换。`AbortSignal` 只在本进程传递。取消通过 preload 内部持有的请求标识转接，主进程校验请求所有者及代次。面板与功能代码分开加载，插槽仅注册描述符或按需打开的面板；`activate` 本身不发请求。

独立 `pluginRegistry` 使用 [`createStore`](../src/state/createStore.ts) 保存主进程核准的只读投影、生命周期状态和各插槽快照。组件通过同文件的 `useStoreSelector`（内部使用 `useSyncExternalStore`）订阅所需切片。`UIContext` 只沿用既有设置跳转能力，无需新增插件状态或凭证。初始快照为空且无授权，主进程数据只按新版本合入。

**确定性 Teardown**

1. 主进程先撤销能力、推进代次并中止正在运行的请求及暂存写入。导航、渲染进程崩溃和窗口关闭沿用 [`clearRendererReady`](../electron/main.ts) 的主窗口生命周期。激活失败也进入清理流程，过期的动态加载结果不能提交。
2. `pluginRegistry` 以一次提交撤下插槽、卸载面板并把焦点归还宿主。激活期间的注册先暂存，只有同一代次激活成功才公开。
3. 触发宿主 `signal`，调用一次 `deactivate`，按注册逆序释放 `disposables`，清除订阅、计时器、音频和 Object URL。每项清理可重试且幂等，单项失败不会跳过后续释放。回调超时按清理失败处理，过期回调无权读写或发送新请求。
4. 按第 5 章执行保留或清理策略。切书、切章、换选区取消关联的任务和结果，插件授权本身可继续使用。主进程按政策版本和渲染代次丢弃迟到结果。React StrictMode 的重复挂载只产生一个有效插件实例。

## 3. 前端与服务扩展插槽

以下宿主路径均指向现有文件，插槽名为新增契约。宿主生成只读快照和明确的用户操作预览，插件不持有 DOM、`Range`、书架 Store、未筛选的 `BookData` 或磁盘会话句柄。外发前仅采集本次授权所需的数据，切书或会话代次变化即丢弃该次结果。

| 插槽                                   | 宿主及入口                                                                                                                                                                              | 约束与 ADR-0002 保护规则                                                                                                                                                                                            |
| -------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `selectionActions`                     | [`TextSelectionMenu`](../src/components/TextSelectionMenu.tsx)、[`useReaderTextSelection`](../src/hooks/reader/useReaderTextSelection.ts)                                               | 从宿主持有的划词快照取最小文本，激活菜单项后再确认发送。Markdown 与 EPUB 分别维护选区定位、偏移、高亮及翻页。插件结果由侧栏或独立弹层呈现。                                                                         |
| `inspectorPanels`                      | [`Sidebar`](../src/components/Sidebar.tsx)、[`SidebarTabNav`](../src/components/sidebar/SidebarTabNav.tsx)                                                                              | 在侧栏容器按需挂载，保留现有导航及窄窗焦点行为。面板只读当前快照和已验证的结果，正文 `baseHtml`、文本叠层和 Viewer 的 layout commit 由原宿主控制。                                                                  |
| `commands` / `headerMenu`              | [`ReaderCommandPalette`](../src/components/ReaderCommandPalette.tsx)、[`commandRegistry`](../src/services/commandRegistry.ts)、[`Header`](../src/components/Header.tsx)                 | 命令与菜单复用操作描述符，通过宿主可用性和键盘导航机制触发。检索、聚焦、快捷键枚举不触发请求。Viewer 切换和进度导航仍走原动作。                                                                                     |
| `ttsBackends`                          | [`ttsController.ts`](../src/controllers/ttsController.ts)、[`tts.ts`](../src/services/tts.ts)、[`SettingsSpeechTab`](../src/components/settings/SettingsSpeechTab.tsx)                  | 保留 Web Speech 接入，插件朗读由用户显式选择。离线路径只保证本机合成，平台网络语音不得作为插件门禁的旁路；部署前验证本地 voice 与默认回退。控制器负责分句、取消、切章来源及位置同步，插件只处理获准的受限语音片段。 |
| `highlightPushTargets`                 | [`HighlightsTab`](../src/components/sidebar/HighlightsTab.tsx)、[`ExportHighlightsModal`](../src/components/ExportHighlightsModal.tsx)                                                  | 外发预览显示目标、选中的高亮与可选批注。推送失败可显式重试，原 `Highlight` / `Annotation`、`bookId` 与本地导出不受影响。不订阅保存事件做自动推送。                                                                  |
| `shelfImportActions` / `remoteSources` | [`DropZone`](../src/components/DropZone.tsx)、[`LibraryHeader`](../src/components/library/LibraryHeader.tsx)、[`bookSessionController.ts`](../src/controllers/bookSessionController.ts) | 书源搜索与下载由用户分别发起。主进程限量下载、校验并完成落盘。本地书架入口复用来源授权、指纹去重、大小/格式检查和 EPUB 磁盘会话。标准导入之后仍由 `App.tsx` 按格式分派给两个 Viewer。                               |
| `aboutActions`                         | [`SettingsShortcutsTab`](../src/components/settings/SettingsShortcutsTab.tsx) 的「关于 LumiRead」卡片                                                                                   | 增加插件信息与审计入口。打开关于页不联网；外部说明链接由用户打开且不附带书籍数据、凭证或设备标识。关于页不接入 Viewer 或正文管线。                                                                                  |

所有插槽遵守 [ADR-0002](adr/0002-domain-segmented-reader-architecture.md) 的双 Viewer 独立与共享纯函数边界，以及 [ADR-0003](adr/0003-local-sources-and-lazy-epub-sessions.md) 和 [ADR-0004](adr/0004-electron-asset-protocol-and-disk-sessions.md) 的来源凭证、Vault 根目录和磁盘 EPUB 会话约束。

## 4. 主进程受控网络桥、凭证库与外连审计

### 4.1 五级硬门禁

| 级别                  | 主进程校验及拒绝条件                                                                                                                                                                                                                                                                               |
| --------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1. 可信入口与用户操作 | 只接受 `electronAPI` 上专用的插件方法。preload 在权限提升、凭证录入、导入确认及网络操作入口同步检查 `navigator.userActivation.isActive`，随后立即 invoke。主进程独立执行 Zod 校验和 `isMainWindowSender`，绑定活跃主帧、渲染代次、实例和一次性操作意图。缺少可信发送者、合法参数或当前意图时拒绝。 |
| 2. 全局协议           | 核验主进程当前版本的联网开关及已同意的免责声明版本和正文摘要。政策缺失、损坏、待持久化或协议版本过期时禁止外连。                                                                                                                                                                                   |
| 3. 实例和能力         | 核验实例启用状态、能力授权、清单或配置包摘要及已批准 Origin，匹配内置操作和凭证槽。凭证必需却无精确匹配、实例停用或策略已变化时拒绝。                                                                                                                                                              |
| 4. 数据与目的地       | 根据清单和操作 Schema 重建请求，限定外发字段、长度、方法与路径。每一跳复核 Origin、DNS 结果、连接地址及重定向行为。来源不明的参数、目标、外发字段或认证信息按拒绝处理。                                                                                                                            |
| 5. 受控传输与预算     | 仅通过本章专用 Session 发送。硬限制并发、请求体、时长、重定向及实际响应流字节，校验返回类型和内容。网络、取消或预算异常均中止流、回收资源并只返回受控错误。                                                                                                                                        |

`electron/main.ts` 负责装配及生命周期，`electron/policy.ts` 继续集中管理发送者和运行时校验，`electron/preload.ts` 只暴露白名单包装方法，IPC 签名归入 `shared/ipcContract.ts`。沿用 preload 里 `writeClipboardPng` 的用户激活检查模式。瞬时用户激活用于确认操作时机，不能证明受损主帧可信。主进程不信任渲染传来的 `userGesture: true` 或时间戳。扩大 Origin 或外发权限、启用配置包等敏感授权由主进程根据规范化数据显示原生确认，确认界面绑定调用的目标与代次。[主进程装配](../electron/main.ts) · [IPC 策略](../electron/policy.ts) · [preload](../electron/preload.ts) · [共享 IPC 契约](../shared/ipcContract.ts)

- 确认操作采用复合 IPC。弹窗准备只读取策略和预览，不能单独写入同意凭据。首次联网确认在一次 IPC 中提交当前同意版本与总开关。启用实例在一次 IPC 中复核并提交配置、批准 Origin 及能力。测试连接、推送、下载等在同一次调用中核验本次意图并发起操作。需要兼做授权的操作也由同一处理器完成，经原生确认后持久化成功才准出站。首次打开总开关本身不发请求。
- L1 写入串行化，调用携带预期策略版本，主进程在原生对话框、DNS 等异步边界后重查，建立连接和释放结果前再核验。关闭、改址或协议升级立即撤销旧代次及已发能力，取消未完成的操作。已发出的字节无法撤回。
- 鼠标点击、键盘激活及真实确认按钮复用同一受限入口。按需加载先完成，再由用户最终确认，避免把瞬时激活延迟到异步回调。朗读等连续操作在一次用户确认中限定片段范围、字节数与有效期，由主进程接管受限子请求，每次重过第 2–5 级。超过已展示范围时暂停并重新确认。网络操作不从挂载、定时器、自动重试或后台事件获取许可。
- 桌面启动时在默认 Session 安装单一 `webRequest.onBeforeRequest` 兜底，覆盖 HTTP(S) 和 WS(S) 的渲染资源、导航、worker 等直接请求。只保留已知本地资产及开发态 Vite 的明确例外，开发例外不随打包版本发布。未知请求归属时拒绝，不能把缺少 `webContentsId` 当成主进程授权。现有更新引擎使用默认 Session 的 `net.fetch`，接入时需把更新传输一并纳入主进程可验证的请求归属机制，或迁到自己的 Session 并同步迁移它的请求头与响应头处理。不得以 Origin 白名单给 renderer 开更新旁路。各 Session 的同名事件由宿主集中注册，避免后注册的 listener 覆盖守卫。保留 `desktopContentSecurityPolicy` 与现有本地协议和导航策略。[现有更新传输入口](../electron/updateRuntime.ts) · [Electron WebRequest](https://www.electronjs.org/docs/latest/api/web-request)

### 4.2 请求分区、重定向与流预算

主进程按需调用 `session.fromPartition('lumiread-net-ephemeral', { cache: false })`。分区无 `persist:` 前缀，不绑定 Viewer 窗口。以该分区的 `Session.fetch()` 使用 Electron `net.fetch` 同一 Chromium 网络栈。全局 `net.fetch()` 固定走默认 Session，插件桥不得直接调用。请求使用 `redirect: 'manual'`、`credentials: 'omit'` 和 `cache: 'no-store'`，不继承桌面 Cookie、HTTP 认证缓存或应用更新令牌，不允许客户端证书选择及环境或系统代理绕过目标校验。[Electron net](https://www.electronjs.org/docs/latest/api/net#netfetchinput-init) · [Electron Session](https://www.electronjs.org/docs/latest/api/session)

1. 标准化初始 URL，拒绝用户信息、片段、未批准协议、端口和路径。公共出站只走 HTTPS。轮询、预连接、替代服务发现等行为不可越过桥。固定和自定义远程地址都解析 A/AAAA 并拒绝未解析或包含禁用地址的集合。IPv4-mapped IPv6 先还原为 IPv4 再分类。公共出站只允许全球单播，屏蔽回环、私网、链路本地、共享地址、未指定、保留、多播、IPv6 ULA 和云元数据地址（包括适配器所在环境使用的已知元数据端点）。回环档只可用用户确认的字面量 Origin，不能触达云元数据或局域网。
2. SSRF 检查需要约束此次实际建连地址。传输适配器必须把已验证地址固定到连接并保留 URL 的 TLS SNI、证书验证及 HTTP Host 语义。连接复用、代理解析、地址回退或二次 DNS 不得改变已批准的地址集合。Electron 公开的 `resolveHost()` 与 `Session.fetch()` 并不构成绑定，单独预检 DNS 或事后观察响应 IP 不满足此要求。实施时须用可验证的连接层方案证明无旁路，包括打包后实测。未具备绑定与验证能力的平台拒绝该档位请求。
3. 手工检查每次 3xx，最多 3 跳。拒绝缺少目标、无法读取或规范化 `Location`、降级协议、循环和不在本次授权范围内的重定向。对同 Origin 跳转也重查地址和路由。跨 Origin 跳转只允许操作明确批准的公开 GET 下载，剥离 `Authorization`、`Proxy-Authorization`、`Cookie`、API Key 类头和敏感查询字段，不为新 Origin 自动补凭证。含私有正文、认证参数或请求体的操作默认拒绝跨 Origin 跳转。逐跳关闭上一步响应流。
4. `Content-Length` 只作提前拒绝。按实际读取并解码后的 chunk 计算字节，响应上限取平台、清单、操作及返回类型硬上限的最小值。下载 EPUB 还必须符合现有文件大小限制，磁盘会话继续执行自身解压预算。到达上限允许完成，超过 1 字节时中止 fetch、取消 reader、删除失败暂存，禁止把部分正文或音频提交给 renderer。计时覆盖 DNS、重定向和读流，响应到达前就申请并发名额。大型返回直接流入暂存文件，IPC 只返回已验证的收据。

### 4.3 四层物理隔离与 Origin-Pinned 凭证

| 层  | 位置与职责                                                                                                                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| L1  | `userData/plugins-policy.json`，主进程 SSOT。独立 Schema 版本、修订号、联网总开关、同意版本与正文摘要、同意时间、启用与能力、Origin、非敏感配置和通过审核的声明。                                                                                            |
| L2  | `userData/service-secrets.enc`，主进程唯一可读写的服务凭证库。用 `safeStorage` 加密每条记录，由不可变实例 ID、`credentialNamespace`、槽 ID 和规范化 Origin 共同定位。密文内部包含绑定字段，解密后再次核验，不能跨 Origin、实例或槽复用。                     |
| L3  | 既有 `lumiread_database`。`LumiReadDB` v3 继续负责书籍、进度、高亮、书签与 `ReaderSettings`。已导入的大书沿用其本地来源引用，书籍文件由核心阅读流程管理。P0/P1 零 Schema 变更。                                                                              |
| L4  | 独立的 `lumiread_plugins_db`，首次实际使用插件数据时才打开，记录以 `pluginId` 隔离。大载荷及暂存位于 `userData/plugin-cache/<pluginId>/`，使用受控文件名、配额、过期策略和目录边界检查。相互独立的数据库和目录用于持久化隔离，权限仍由主进程与受控宿主执行。 |

L1/L2 都使用同目录独占临时文件，权限 `0o600`，写入并同步后原子替换，按平台能力同步父目录。Windows 依赖用户目录 ACL 实现等效隔离。读取前验证文件边界、类型、大小与 Schema，拒绝越界路径和符号链接，提交失败时不得把新增授权视为生效。失败的撤销继续在当前进程关闭外连并等待重试，若无法持久化，界面明确告知停用尚未保存。L3 和 `libraryBackupSchema` 不写入插件权限、配置、凭证或缓存，备份导入也不能恢复这些内容。现有备份导出书籍元数据、笔记、高亮、书签和可选设置，正文及来源凭证不随导出。[存储](../src/services/storage.ts) · [Zod Schema](../src/schemas/reader.ts) · [备份](../src/services/libraryBackup.ts)

凭证只可从主进程发起的原生安全输入界面录入，例如按平台接入系统凭证 UI。普通 React 输入框、preload 与 `electronAPI` 参数不接触值。主进程控制输入界面所显示的服务与 Origin，结束后将凭证存入对应槽，渲染进程只收到状态。无法提供原生安全输入时，禁用需要凭证的相应能力。

所有平台都须验证实际密钥受到硬件保护，且 `safeStorage` 当前可用后才能读写持久凭证。优先用异步 API 处理暂时不可用和轮换。`isEncryptionAvailable()`、`isAsyncEncryptionAvailable()`、DPAPI 或 Keychain 名称本身都不证明硬件保护，Linux `basic_text` 或同等降级一律禁用。具体平台无法提供可验证证据时，按会话内存模式运行。禁止复用 `sourceFiles.ts` 的非 Windows 明文回退。Origin 修改立即使旧授权与旧槽失效，由用户重新批准和录入。主进程仅在最终目的地通过校验后注入允许的认证头，响应返回前删除非业务数据与可能回显的凭证。[本地来源的独立策略](../electron/sourceFiles.ts) · [Electron safeStorage](https://www.electronjs.org/docs/latest/api/safe-storage)

### 4.4 Portable 跨机自愈

按现有 `resolvePortableUserDataDir` 解析可写的 `LumiRead-Data`，遵循 `main.ts` 实际选定的 `app.getPath('userData')`。Portable 目录不可写且应用回退到系统用户目录时，插件不自行写回移动盘或查找旧凭证。[Portable 路径](../electron/portableMode.ts) · [主进程](../electron/main.ts)

主进程首次需要凭证时区分硬件保护或密钥暂不可用，与确认密文不可解密。前者保留密文并标为「已锁定」，允许用户重新录入只驻当前会话的凭证。后者撤销受影响槽的联网能力，在用户明确录入并提交替换前保留原密文。确认持久替换时，以用户私有权限隔离不可解密的旧密文并原子提交新记录。清理时同步清除该实例的隔离副本。仍不可确认硬件保护时只驻内存。两种恢复都需复核当前免责声明、插件授权和精确 Origin，不自动重试、迁移到新 Origin 或改动书架。已有 EPUB 来源凭证若需重新定位，仍走现有本地恢复流程。

### 4.5 内存审计与日志脱敏

主进程维护有界内存环形日志，记录时间、实例 ID、操作 ID、规范化 Origin、结果码、用时和收发字节计数。默认只保留最近 256 条，禁用的请求只记可安全识别的字段。UI 通过只读 IPC 查看，关闭应用时清除，审计不会落盘、上传或写进备份。

`electron/logger.ts` 的 `createDesktopLogger` 会格式化对象并写入轮转日志，写失败时还会打印到控制台。插件调用前必须先投影为允许列表，仅允许固定消息、错误码和必要的非敏感计数，不能把原始请求、响应、异常对象或堆栈传给它。过滤认证头、Cookie、键值、正文、批注、路径、查询、片段和含凭证的任意 URL，覆盖大小写变体和嵌套值。主进程事件、调试日志和 IPC 错误走同一脱敏边界。对外返回固定错误码，不透传服务响应报错。[桌面日志实现](../electron/logger.ts)

## 5. 设置「扩展与联网」

### 5.1 设置工作台接入

- 给 `SETTINGS_TABS` 添加 `extensions`，放在「数据与备份」之后、「软件更新」之前，作为第 7 个 Tab。桌面原有 7 个页签，因此接入后共 8 个，「软件更新」移到第 8；`WEB_SETTINGS_TABS` 仍只排除 `updates`，Web 共 7 个。沿用 `handleTabListKeyDown`、Tab 与面板的无障碍关联及搜索命中回焦。[设置工作台](../src/components/SettingsModal.tsx)
- 用 `React.lazy` 和 `Suspense` 载入 `SettingsExtensionsTab`，只在设置打开且该 Tab 激活时挂载。对此 Tab 取 `hasPreview: false`，沿用无预览布局与 M3E 语义令牌。复用 `settingsWorkbench.css` 已有卡片样式，新样式留在异步 chunk。控制 Tailwind 全局扫描产生的额外工具类，构建前后核对首屏 CSS 增量为 **0 kB（0 字节）**。[现有工作台样式](../src/components/settings/settingsWorkbench.css)
- 在 `SETTINGS_SECTIONS` 为 `extensions` 登记「插件」「联网」「免责声明」「凭证」「导入配置」「外连审计」，用 `data-setting` 等现有锚点定位。Web 搜索词条只能定位只读说明。`getSettingsTabDefaults('extensions', settings)` 固定返回 `{}`，因此无「重置本页」入口。全局「恢复默认设置」只处理 `ReaderSettings`。联网状态从主进程提交结果更新，不触发阅读设置自动保存。[设置目录](../src/components/settings/settingsCatalog.ts)

### 5.2 四段式布局

1. **总开关与免责声明卡。** 显示当前运行状态、同意版本和条款入口。未同意时点击开关进入确认，期间保持关闭。已同意但总开关关闭时，重新开启仍需用户操作。关闭总开关立即取消全部联网操作。
2. **纯本地与联网分栏插件卡。** 宽屏并列，窄屏堆叠。联网插件卡显示隐私档位、目标 Origin、允许外发的类别、凭证状态及启用状态。凭证录入、目的地修改、测试连接和停用分别提供明确入口。纯本地插件可独立启停。
3. **Type B 声明式导入区。** 由用户选择本地 JSON/YAML 或明确请求下载，随后显示第 6 章的审核摘要。导入成功默认停用。导入区提供被替换版本、失败和待审核状态的可见反馈。
4. **Web 只读降级卡。** Web 用此卡说明联网插件仅在 Electron 桌面端可用，并提供跳转「数据与备份」的本地导出入口。前三段的交互控件仅在桌面呈现。`dev:web` 沿用 `index.html` 的 `script-src 'self'` 与 `connect-src 'self' lumiread-asset:`，不加第三方来源或官方 CORS 代理。[Web CSP](../index.html)

### 5.3 两档停用与清理

- **仅停用保留数据。** 主进程撤销运行能力并中止任务，宿主完成 Teardown，保留插件配置、密文凭证、L4 数据和缓存。重新启用复核当前条款、目标和授权。内存凭证在失效或应用退出后需要重新录入。
- **停用并彻底清理插件数据与凭证。** 用户确认后，L1 先持久化停用及待清理标记，随即撤销任务，清除该实例的配置与授权、L2 密文及隔离副本、内存凭证、L4 数据行与受控缓存目录。配置包实例同时移除，内置模块回到未配置的关闭状态。卸载、重启或 IndexedDB 被占用时保留待清理标记并重试。全部清理完成后删除标记，之前不得重新启用或显示成功。清理保留全局开关、全局同意记录及其他实例的数据。删除目录前验明归属、真实路径和祖先边界，拒绝跟随符号链接。

两档停用均无权删除核心书架、笔记、高亮或书签。远程书先限量下载到 L4 暂存，验证格式、大小和指纹，再经用户选择的原生保存位置完整落盘到插件目录以外。通过现有原生文件选择流程取得本地来源授权，复用书架导入、去重和磁盘会话，按既有持久化策略保存书架记录。只有保存及导入完成、从核心书架可离线重开后，才能显示「已缓存，可离线阅读」。因此标为已缓存的大书在两档停用后仍可离线打开。待导入的暂存没有离线承诺，可以随插件清掉。清理不调用 `StorageService.deleteBook`，也不让核心书籍的 `sourcePath` 指向 `plugin-cache`。[现有书架存储](../src/services/storage.ts) · [来源授权和磁盘 EPUB 会话](adr/0004-electron-asset-protocol-and-disk-sessions.md)

### 5.4 联网服务免责声明 v1

> **LumiRead 联网服务使用说明与免责声明（v1）**
>
> 1. **默认离线与零遥测。** LumiRead 的联网扩展默认关闭，应用不收集或发送遥测数据。离线阅读和本地备份无需开启联网扩展。开启总开关后，只有您授权的插件才能按您的操作访问获准的服务。
> 2. **直连第三方与隐私责任。** LumiRead 从您的设备向您批准的服务发送该操作所需的数据，可能包括选中文字、朗读片段、批注或查询内容。服务提供方可能接收您的 IP 地址及请求信息，并依其条款与隐私政策处理数据。请在发送前核对目标和内容，确认您有权提供相关数据。
> 3. **BYOK、费用与可用性。** 使用自备 API Key（BYOK）的服务时，请负责保管、轮换或撤销您的凭证，并承担该服务向您的账户收取的费用。服务可用性、限额、价格和输出质量由服务提供方决定。请在使用前查看其当时的服务条款。
> 4. **版权与抓取合规。** 搜索、抓取、下载、转换或转发送前，请确认来源允许您的用途并取得所需授权。请遵守适用的版权规定、网站服务条款和访问限制，尊重作者与权利人的权益。
> 5. **本机回环与局域网风险。** 回环服务由您在设备上运行或安装，可能读取、记录或转发请求数据。将本机服务暴露给局域网或通过本机代理转发，会扩大访问范围。请核对服务监听地址、访问控制及上游配置，并仅使用您信任的服务。
> 6. **无官方背书。** LumiRead 提供连接入口。内置适配器、配置包和列表展示均不代表 LumiRead 对第三方服务、配置发布者或其内容作出背书、保证或承诺。

首次开启时使用 `src/components/ModalShell.tsx` 的确认模式，提供 `titleId`、`descriptionId` 和 `initialFocusRef`。初始焦点置于「暂不开启」，长正文可键盘滚动，明确勾选并点击「同意并开启」后才调用复合 IPC。关闭、Esc 和遮罩退出都等同「暂不开启」，返回触发控件。提交期间禁用重复确认，成功后才切换状态，失败保持关闭并显示可操作的原因。[既有 ModalShell](../src/components/ModalShell.tsx)

主进程维护当前条款版本与正文摘要。任何条款改版都发布新版本，升级时冻结联网扩展、取消旧任务，保留策略及数据以供重新审核。旧版本、未知版本或摘要不匹配时均不得联网。同意新版与再开总开关在一次提交中生效，之后各插件仍按自身授权判断。已扩大 Origin、外发类别或能力的实例仍需单独重批。纯本地阅读、插件和备份不受协议冻结影响。

## 6. Type B 声明式配置包

### P1 桌面版 JSON 格式

在「扩展与联网」中选择本地 JSON 文件，核对目标 Origin 和发送字段后确认导入。每次导入创建一个独立的停用实例。启用后，AI 实例使用自己的凭证槽。JSON Webhook 实例只将显式选用的字段发送到该包声明的 HTTPS Origin。

```json
{
  "schemaVersion": 1,
  "packageId": "reading-notes",
  "version": "1.0.0",
  "displayName": "阅读笔记 Webhook",
  "adapterId": "webhook",
  "origin": "https://example.com",
  "options": {
    "path": "/webhook/reading-notes",
    "fields": {
      "content": "{{text}}",
      "note": "{{note}}",
      "title": "{{bookTitle}}",
      "author": "{{author}}"
    }
  }
}
```

AI 端点预设使用同样的包元数据，将 `adapterId` 改为 `ai`，并在 `options` 中填写 `provider` 和 `model`。协议值为 `openai`、`claude`、`gemini` 或 `ollama`。OpenAI 兼容服务和 Ollama 可填写可选的 `path` 覆盖默认的 `/v1/chat/completions`。Ollama 使用 IP 字面量回环 Origin，例如 `http://127.0.0.1:11434`。

内置 JSON Webhook 可使用通用 JSON、私密 Webhook URL 或 flomo 模式。私密模式在主进程凭证窗口录入完整 URL，路径与查询串沿用该实例的 Origin 绑定。网页归档使用已批准的 HTTPS Origin，只抓取同源静态图片。

### 6.1 Zod Schema 与语义校验

P1 本地导入接受 UTF-8 JSON 单文档，上限 128 KiB，解析深度不超过 16。解析器拒绝重复键、原型污染键和未知字段。主进程先限量读取，再按适配器执行 Zod 校验。以下为通用配置包的 v1 设计草案，桌面版 P1 采用上一节列出的 AI 与 Webhook 预设。

```ts
import { z } from 'zod';

const slug = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const entryKey = z.string().regex(/^[A-Za-z][A-Za-z0-9_]{0,31}$/);
const template = z.string().max(512);

const bindings = z.record(entryKey, template).refine(value => Object.keys(value).length <= 16);

const operation = z.strictObject({
  id: slug,
  preset: slug,
  path: z.array(template.min(1)).max(8),
  query: bindings.optional(),
  jsonFields: bindings.optional(),
  responseMapping: slug,
  maxResponseBytes: z.int().positive(),
});

export const typeBPackageSchema = z.strictObject({
  schemaVersion: z.literal(1),
  packageId: slug,
  version: z.string().regex(/^\d{1,6}\.\d{1,6}\.\d{1,6}$/),
  displayName: z.string().trim().min(1).max(80),
  adapterId: slug,
  privacyTier: z.enum(['local-loopback', 'fixed-remote', 'user-configured-remote']),
  origin: z.string().max(512),
  credentialSlot: slug.optional(),
  options: z
    .record(entryKey, z.union([z.string().max(256), z.number().finite(), z.boolean()]))
    .refine(value => Object.keys(value).length <= 16),
  operations: z.array(operation).min(1).max(16),
});

export type TypeBPackage = z.infer<typeof typeBPackageSchema>;
```

- 逐层严格校验未知字段和对象键。拒绝脚本、二进制包、模块路径、自定义 Header、回调、正则表达式、选择器、任意表达式或可执行 HTML。`path` 是相对路径段数组。`preset` 与 `responseMapping` 只引用适配器预设，由预设定义 HTTP 方法、可用路径、请求字段、外发分类、凭证头和响应 Schema。响应需先校验再转换为第 2 章的 DTO。
- 主进程规范化 `origin` 后再按隐私档及适配器策略交叉校验。固定 Origin 必须在适配器的固定列表，自定义 Origin 必须由用户确认，回环只在明确支持回环的预设开放。拒绝重复操作 ID、未声明槽、超出适配器的预算和未知选项。校验后由宿主生成 `PluginManifest`，能力、`dataEgress` 和 `credentialNamespace` 由预设推导，配置包无权增授。配置包只携带凭证槽的名称，不能携带值或默认密钥。
- `{{var}}` 仅允许适配器对该操作、该字段明确列出的变量，变量名匹配 `[A-Za-z][A-Za-z0-9_]{0,31}`，例如经批准的 `sourceQuery` 或 `languageTag`。匹配不到、语法不完整、出现嵌套或多轮插值时拒绝。每个变量来源只能是用户确认的操作入参或通过类型检查的非敏感选项。插件不能读取环境变量、文件、其他变量域或凭证。
- 展开限于路径段值、查询值或 JSON 字段值。协议、主机、端口、方法、键名和 Header 禁止插值。路径段逐段编码并拒绝分隔符、点段、控制字符和可变结构，查询由 `URLSearchParams` 编码，JSON 值交给结构化序列化。展开后复查长度、Origin、路径和声明的外发字段，具体适配器可禁止在 URL 中发送正文和批注。

### 6.2 导入审核和下载包校验

本地导入先由用户选择文件。主进程解析后生成清单摘要和短时审核收据，绑定原始摘要、实例、当前策略修订号和渲染代次。UI 用纯文本显示包名、版本、适配器、能力、目标 Origin、外发字段、凭证用途和预算。替换时列出权限差异。用户确认时通过一次 IPC 消费收据，再检查绑定及当前策略后原子写入 L1。导入默认停用，不试探服务，任何变更都需重新审核。包提供的 `packageId` 只作展示与更新识别，不能借同名覆盖内置模块或读取其他实例的数据。

下载先由用户输入或选择精确的 `https:` URL 和预期 `sha256`（64 位十六进制字符），并审核下载目的地。哈希应来自用户认可的独立来源。使用受审内置下载操作，按一次性实例授权通过五级门禁，要求全局联网及当前免责声明。下载不带插件凭证或阅读数据。跨 Origin 默认拒绝，确有发布方跳转时也只能使用本次明确审核过的目标。对原始包文件字节限流并计算 SHA-256，要求无内容编码转换，比较通过后才解析。Electron fetch 的 `integrity` 参数不能承担校验。下载成功仍进入本地导入的第二段审核。SHA-256 仅验证预期内容完整性，发布者身份及新增权限仍需审核。[Electron net](https://www.electronjs.org/docs/latest/api/net#netfetchinput-init)

## 7. 开发者接入 Checklist

1. [ ] **声明插件类型及用途。** 复用可满足需求的内置适配器，明确 Type A 或 Type B、稳定 ID、隐私档位、能力和开放阶段。
2. [ ] **审查数据流。** 为每个操作列出最少外发字段、用户确认时展示的内容、精确目标、路由、凭证槽、请求及响应上限和超时。
3. [ ] **接入受控桥。** 为新入口执行五级门禁，提供复合 IPC、取消和代次检查。验证未经操作、授权过期、子帧、改址与关闭后的外连均失败。
4. [ ] **复查安全红线。** 检查 SSRF、逐跳连接绑定、凭证剥离、响应实读字节、日志脱敏、原生凭证输入及全平台内存降级。遵守 ASAR、Fuses、CSP 与沙箱边界。
5. [ ] **接入设置。** 使用 `extensions` 的能力说明、同意、Origin 审核及停用入口，Web 保持只读。Type B 同时验证 Schema、模板约束、下载摘要和替换审核。
6. [ ] **接入插槽。** 用独立 `pluginRegistry` 注册并验证失败和取消时按顺序 Teardown，核对焦点归还和运行时资源回收。
7. [ ] **自检双 Viewer。** 分别覆盖 `MarkdownViewer` 和 `EpubViewer` 的滚动、分页、划词、高亮、进度及适用的朗读切章。检查正文 DOM、文本叠层偏移、Vault 和磁盘会话仍由宿主控制。
8. [ ] **自检数据隔离。** 证明 P0/P1 零核心 Schema 变更，备份不含插件数据，Portable 跨机凭证按约定恢复，两档停用均不影响已导入书籍和笔记。
9. [ ] **验证首屏与主进程预算。** 使用静态可枚举的动态 `import()` 和 `React.lazy`，在 `LAZY_CHUNK` 增补新增惰性产物名的匹配项。运行 `npm run build` 和 `npm run check:first-screen`。当前守卫沿 `dist/index.html` 和 Vite manifest 的静态依赖收集 JS/CSS，限制首屏 JS gzip 350 kB、raw 1100 kB、CSS gzip 30 kB，限制 `dist-electron/main.js` raw 950 kB（均为十进制 kB）。它拒绝 `LAZY_CHUNK` 命中的首屏资源。额外比较前后首屏 CSS 字节及 ASAR 体积，核验主进程适配器确实独立成异步 chunk 并随包交付。[预算脚本](../scripts/assert-first-screen-budget.mjs) · [构建配置](../vite.config.ts)
10. [ ] **登记测试并提供证据。** 在 `tests/index.test.ts` 的 `registeredTestFiles` 登记新测试文件。覆盖默认零插件请求、五级拒绝、DNS 与重定向、超限及取消、两档停用、Portable 恢复、Web 降级与两个 Viewer 回归。用真实打包 Electron 验证传输与默认 Session 直连拦截。执行 `npm test`、`npm run type-check` 与 `npm run format:check`，用「文件 + 用例名」归档证据。[测试入口](../tests/index.test.ts)
