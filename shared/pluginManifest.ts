export type PrivacyTier =
  'local-only' | 'local-loopback' | 'fixed-remote' | 'user-configured-remote';
export type PluginId = string;
export type DataEgressKind =
  | 'selectionText'
  | 'ttsSegment'
  | 'highlightText'
  | 'annotationNote'
  | 'sourceQuery'
  | 'sourceItemId'
  | 'languageTag'
  | 'selectionContext'
  | 'chapterText'
  | 'bookTitle'
  | 'author'
  | 'pageUrl';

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

export type NetworkScope =
  | {
      readonly tier: 'local-only' | 'local-loopback' | 'user-configured-remote';
      readonly origin?: string;
    }
  | { readonly tier: 'fixed-remote'; readonly origins: readonly string[] };

export interface PluginOperation {
  readonly id: string;
  readonly capability: PluginCapability;
  readonly dataEgress: readonly DataEgressKind[];
  readonly maxRequestBytes: number;
  readonly maxResponseBytes: number;
}

export interface PluginPermissionManifest {
  readonly manifestVersion: 1;
  readonly pluginId: PluginId;
  readonly displayName: string;
  readonly version: string;
  readonly status: 'available' | 'coming-soon';
  readonly networkScope: NetworkScope;
  readonly dataEgress: readonly DataEgressKind[];
  readonly credentialNamespace: string | null;
  readonly credentialSlots?: readonly string[];
  readonly maxResponseBytes: number;
  readonly requiredCapabilities: readonly PluginCapability[];
  readonly operations: readonly PluginOperation[];
}

export type PluginInput = Readonly<Partial<Record<DataEgressKind, string>>>;
export interface PluginRequest {
  readonly operationId: string;
  readonly input: PluginInput;
}

export type PluginError =
  | 'denied'
  | 'stale-policy'
  | 'credential-required'
  | 'invalid-input'
  | 'blocked-destination'
  | 'budget-exceeded'
  | 'invalid-response'
  | 'storage-error'
  | 'unavailable'
  | 'aborted';
export type PluginResult<T> = { ok: true; value: T } | { ok: false; code: PluginError };

export type PluginResponse =
  | { readonly kind: 'text'; readonly text: string }
  | { readonly kind: 'audio'; readonly mime: string; readonly bytes: ArrayBuffer }
  | { readonly kind: 'sources'; readonly items: readonly { id: string; title: string }[] }
  | { readonly kind: 'staged-book'; readonly receiptId: string }
  | { readonly kind: 'web-archive'; readonly mhtml: string; readonly title: string }
  | { readonly kind: 'release'; readonly tag: string; readonly notes: string; readonly url: string }
  | { readonly kind: 'ack' };

const planned = {
  manifestVersion: 1,
  version: '0.0.0',
  status: 'coming-soon',
  operations: [],
} as const;
const customRemote = { tier: 'user-configured-remote' } as const;

export const PUSH_FIELDS = ['highlightText', 'annotationNote', 'bookTitle', 'author'] as const;
export const AI_FIELDS = ['selectionText', 'selectionContext', 'chapterText'] as const;
const fixed = (origin: string): NetworkScope => ({ tier: 'fixed-remote', origins: [origin] });

export function pluginManifest(
  pluginId: string,
  displayName: string,
  networkScope: NetworkScope,
  operations: readonly PluginOperation[],
  creditor?: string,
  extraCapabilities: readonly PluginCapability[] = [],
): PluginPermissionManifest {
  return {
    manifestVersion: 1,
    pluginId,
    displayName,
    version: '1.0.0',
    status: 'available',
    networkScope,
    dataEgress: [...new Set(operations.flatMap(operation => operation.dataEgress))],
    credentialNamespace: creditor ? pluginId : null,
    credentialSlots: creditor ? [creditor] : undefined,
    maxResponseBytes: Math.max(...operations.map(operation => operation.maxResponseBytes)),
    requiredCapabilities: [
      ...new Set([...operations.map(operation => operation.capability), ...extraCapabilities]),
    ],
    operations,
  };
}

export const pushOperation: PluginOperation = {
  id: 'push',
  capability: 'highlightPushTargets',
  dataEgress: PUSH_FIELDS,
  maxRequestBytes: 32 * 1024,
  maxResponseBytes: 256 * 1024,
};

export const aiOperations: readonly PluginOperation[] = [
  {
    id: 'explain',
    capability: 'selectionActions',
    dataEgress: ['selectionText', 'selectionContext'],
    maxRequestBytes: 32 * 1024,
    maxResponseBytes: 512 * 1024,
  },
  {
    id: 'summarize',
    capability: 'inspectorPanels',
    dataEgress: ['chapterText'],
    maxRequestBytes: 128 * 1024,
    maxResponseBytes: 512 * 1024,
  },
];
export const AI_CAPABILITIES = ['commands', 'headerMenu'] as const;

export const BUILT_IN_PLUGIN_MANIFESTS: readonly PluginPermissionManifest[] = [
  {
    ...planned,
    pluginId: 'translation',
    displayName: '文本翻译',
    networkScope: customRemote,
    dataEgress: ['selectionText', 'languageTag'],
    credentialNamespace: 'translation',
    maxResponseBytes: 256 * 1024,
    requiredCapabilities: ['selectionActions', 'inspectorPanels'],
  },
  {
    ...planned,
    pluginId: 'remote-tts',
    displayName: '联网朗读',
    networkScope: customRemote,
    dataEgress: ['ttsSegment', 'languageTag'],
    credentialNamespace: 'remote-tts',
    maxResponseBytes: 8 * 1024 * 1024,
    requiredCapabilities: ['ttsBackends'],
  },
  pluginManifest('highlight-push-obsidian', '推送到 Obsidian', { tier: 'local-only' }, [
    { ...pushOperation, dataEgress: [], maxResponseBytes: 0 },
  ]),
  pluginManifest(
    'highlight-push-anki',
    '推送到 Anki',
    {
      tier: 'local-loopback',
      origin: 'http://127.0.0.1:8765',
    },
    [{ ...pushOperation, dataEgress: ['highlightText', 'annotationNote', 'bookTitle'] }],
  ),
  pluginManifest(
    'highlight-push-readwise',
    '推送到 Readwise',
    fixed('https://readwise.io'),
    [pushOperation],
    'token',
  ),
  pluginManifest(
    'highlight-push',
    '推送到 JSON Webhook',
    customRemote,
    [pushOperation],
    'webhook-url',
  ),
  pluginManifest('ai-assistant', 'AI 助手', customRemote, aiOperations, 'api-key', AI_CAPABILITIES),
  pluginManifest(
    'ai-assistant-ollama',
    'AI 助手 · Ollama',
    { tier: 'local-loopback' },
    aiOperations,
    undefined,
    AI_CAPABILITIES,
  ),
  pluginManifest('web-clipper', '归档网页', customRemote, [
    {
      id: 'clip',
      capability: 'shelfImportActions',
      dataEgress: ['pageUrl'],
      maxRequestBytes: 12 * 1024,
      maxResponseBytes: 8 * 1024 * 1024,
    },
  ]),
  pluginManifest('update-checker', '检查 GitHub Releases', fixed('https://api.github.com'), [
    {
      id: 'check',
      capability: 'aboutActions',
      dataEgress: [],
      maxRequestBytes: 1024,
      maxResponseBytes: 1024 * 1024,
    },
  ]),
  {
    ...planned,
    pluginId: 'remote-source',
    displayName: '远程书源',
    networkScope: customRemote,
    dataEgress: ['sourceQuery', 'sourceItemId'],
    credentialNamespace: 'remote-source',
    maxResponseBytes: 8 * 1024 * 1024,
    requiredCapabilities: ['remoteSources', 'shelfImportActions'],
  },
];

export const CURRENT_DISCLAIMER_VERSION = 1;
export const NETWORK_DISCLAIMER_TITLE = 'LumiRead 联网服务使用说明与免责声明';
export const NETWORK_DISCLAIMER_SECTIONS = [
  [
    '默认离线与零遥测',
    'LumiRead 的联网扩展默认关闭，应用不收集或发送遥测数据。离线阅读和本地备份无需开启联网扩展。开启总开关后，只有您授权的插件才能按您的操作访问获准的服务。',
  ],
  [
    '直连第三方与隐私责任',
    'LumiRead 从您的设备向您批准的服务发送该操作所需的数据，可能包括选中文字、朗读片段、批注或查询内容。服务提供方可能接收您的 IP 地址及请求信息，并依其条款与隐私政策处理数据。请在发送前核对目标和内容，确认您有权提供相关数据。',
  ],
  [
    'BYOK、费用与可用性',
    '使用自备 API Key（BYOK）的服务时，请负责保管、轮换或撤销您的凭证，并承担该服务向您的账户收取的费用。服务可用性、限额、价格和输出质量由服务提供方决定。请在使用前查看其当时的服务条款。',
  ],
  [
    '版权与抓取合规',
    '搜索、抓取、下载、转换或转发送前，请确认来源允许您的用途并取得所需授权。请遵守适用的版权规定、网站服务条款和访问限制，尊重作者与权利人的权益。',
  ],
  [
    '本机回环与局域网风险',
    '回环服务由您在设备上运行或安装，可能读取、记录或转发请求数据。将本机服务暴露给局域网或通过本机代理转发，会扩大访问范围。请核对服务监听地址、访问控制及上游配置，并仅使用您信任的服务。',
  ],
  [
    '无官方背书',
    'LumiRead 提供连接入口。内置适配器、配置包和列表展示均不代表 LumiRead 对第三方服务、配置发布者或其内容作出背书、保证或承诺。',
  ],
] as const;

export async function hashPluginContent(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, '0')).join('');
}

export function calculateDisclaimerHash(): Promise<string> {
  return hashPluginContent(
    JSON.stringify([
      CURRENT_DISCLAIMER_VERSION,
      NETWORK_DISCLAIMER_TITLE,
      NETWORK_DISCLAIMER_SECTIONS,
    ]),
  );
}
