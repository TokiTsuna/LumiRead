# Elysia JS 使用可能性探索

> 状态：探索性分析，尚未进入实施。
> 目标：评估在 LumiRead 中引入 [Elysia JS](https://elysiajs.com/)（Bun 优先的 TypeScript Web 框架）的可行性与最佳切入点。

## 1. 什么是 Elysia

Elysia 是一个构建在 Bun 运行时之上的 TypeScript Web 框架，主打：

- 端到端类型安全（路由、参数、响应类型推导）
- 极简 API 与链式路由
- 内置 OpenAPI / Swagger 支持
- 插件体系（html、cors、jwt、trpc 等）
- WebSocket / 流式响应
- 性能表现优秀

当前版本（实测）：`elysia@1.4.29`。

## 2. 实测 Spike

在当前环境用 Bun 启动了一个最小 Elysia 服务：

```ts
import { Elysia } from 'elysia';

const app = new Elysia()
  .get('/', () => ({
    ok: true,
    service: 'LumiRead spike',
    codename: 'Lumen Mentis',
  }))
  .get('/health', () => ({ status: 'healthy' }))
  .listen(3210);

console.log(`Elysia listening on ${app.server?.url}`);
```

结果：

```bash
$ curl http://localhost:3210/
{"ok":true,"service":"LumiRead spike","codename":"Lumen Mentis"}

$ curl http://localhost:3210/health
{"status":"healthy"}
```

结论：Elysia 可以在本机正常安装、启动并提供本地 HTTP API。

## 3. 可能的集成方式

### 方案 A：本地伴生服务（可选功能）

- 用 Bun 启动一个独立的 Elysia 进程，由 Electron 主进程按需 spawn。
- 提供本地 REST / WebSocket API，例如：
  - 全文搜索索引服务
  - 插件 / 外部工具控制阅读器
  - 导出 / 导入批量任务
- 优点：不污染 Electron 主进程，类型安全，易于扩展。
- 缺点：需要额外运行时（Bun）或把 Bun 打进安装包，体积与复杂度上升。

### 方案 B：云端同步后端（独立仓库/服务）

- 将 Elysia 作为 LumiRead Sync Server，提供多设备同步：
  - 书架、高亮、书签、阅读进度
  - 用户账号 / 认证
  - WebSocket 实时同步
- 优点：与桌面端解耦，适合长期演进；Elysia 的 OpenAPI 与类型安全非常适合 API 服务。
- 缺点：需要服务器运维、数据加密与隐私设计；与当前“100% 离线”定位冲突，应作为可选服务而非默认依赖。

### 方案 C：本地开发工具链

- 在开发期用 Elysia 提供 mock API 或夹具服务。
- 当前项目已有示例 Markdown / EPUB，必要性不高。

### 方案 D：替代 Electron IPC

- 不建议。
- Electron 主进程与渲染进程之间应继续使用 `contextBridge` + `ipcRenderer`，而不是本地 HTTP。
- 本地 HTTP 会引入端口占用、CORS、鉴权、额外攻击面，收益不如 IPC。

## 4. 技术约束与风险

| 维度     | 说明                                                                                                     |
| -------- | -------------------------------------------------------------------------------------------------------- |
| 运行时   | Elysia 依赖 Bun；Electron 主进程是 Node。默认打包 Electron 应用时不能直接 `import` Elysia 到主进程运行。 |
| 体积     | 若要随桌面应用分发，需要附带 Bun 运行时或使用 Bun 编译为可执行文件，会增加安装包体积。                   |
| 安全     | 本地 HTTP 服务需要处理端口冲突、CSRF、本地鉴权；如果暴露到 `0.0.0.0` 还有局域网风险。                    |
| 离线优先 | LumiRead 当前数据全在 IndexedDB，无服务器依赖。引入服务端能力不应破坏离线可用性。                        |
| 收益     | 当前功能并不缺少“后端”；Elysia 只有在出现同步、插件 API、Webhook、多端协作等真实需求时才体现价值。       |

## 5. 建议

### 短期

- **不将 Elysia 集成到 LumiRead 桌面端核心**。
- 继续使用 Electron IPC 处理桌面本地能力。
- 如果只是为了“尝试”，可以作为独立实验项目，不进主仓库依赖。

### 中期（如果出现明确需求）

1. 新建独立包，例如 `packages/lumiread-server` 或独立仓库 `LumiRead-Sync`。
2. 使用 `bun create elysia` 初始化服务。
3. 定义共享类型：`BookMetadata`、`Highlight`、`Bookmark`、`ReaderSettings`。
4. 实现同步协议与冲突合并策略。
5. 增加认证、限流、TLS 等生产级配置。

### 潜在落地场景

- 多设备阅读进度 / 高亮同步
- 浏览器端 Web 版共用同一套后端
- 为 Obsidian / 其他工具提供本地或云端 API
- 插件系统通过本地 WebSocket 与阅读器通信

## 6. 结论

Elysia JS **技术上可行**，并且作为独立同步/API 服务很有潜力；但**当前阶段不适合作为 LumiRead 桌面应用的核心依赖**。建议保持离线优先架构，把 Elysia 放入未来的独立服务层。
