import { READER_SHORTCUTS } from '@/constants/shortcuts';
import { isEqualSettings, type AmbientSoundType } from '@/schemas/reader';
import { DEFAULT_SETTINGS } from '@/services/storage';
import type { ReaderSettings } from '@/types/reader';

export const SOUND_LABELS: Record<AmbientSoundType, string> = {
  off: '关闭',
  white: '白噪音',
  pink: '粉红噪音',
  brown: '布朗噪音',
  rain: '柔和雨声',
};

const SETTINGS_SECTIONS = {
  typography: [
    ['presets', '排版预设', 'preset 自定义'],
    ['fontFamily', '字体', 'font Inter Source Serif Maple Mono 楷体'],
    ['fontSize', '字号', 'font size'],
    ['lineHeight', '行距', 'line height'],
    ['maxWidth', '版宽', 'width 全宽'],
    ['letterSpacing', '字距', 'letter spacing'],
    ['paragraphSpacing', '段距', 'paragraph spacing'],
    ['textAlign', '文本对齐', 'alignment'],
    ['writingMode', '书写方向', '横排 竖排 vertical'],
    ['scriptConversion', '繁简转换', '简体 繁體 Chinese'],
    ['readingMode', '阅读模式', '连续滚动 双栏分页 pagination'],
    ['readingSpeedCpm', '阅读速度', '时长估算 reading speed'],
    ['txtHeuristicUnwrap', 'TXT 智能合并断行', '净化 硬回车 unwrap'],
    ['cjkCornerQuotes', 'TXT 中文直角引号', '净化 quotes'],
    ['textReplaceRules', '文本清洗规则', 'TXT Markdown 查找 替换 删除'],
  ],
  appearance: [
    ['theme', '主题配色', 'theme 纸白日间 羊皮纸 暗夜深空 森林静谧 暮光琥珀'],
    ['m3eDynamicEnabled', '启用动态强调色', 'M3E dynamic accent'],
    ['m3eFollowCover', '跟随当前书籍封面取色', 'cover'],
    ['m3eSeed', '种子色', 'seed 自定义 取色'],
    ['enableMermaid', 'Mermaid 矢量图表引擎', 'diagram'],
    ['mermaidLook', '视觉风格', 'Mermaid 经典矢量 手绘草图'],
    ['showCodeLineNumbers', '显示代码行号', 'code line numbers'],
  ],
  speech: [
    ['ttsVoice', '系统发音人', 'TTS voice 中文 英文'],
    ['ttsRate', '朗读语速', 'TTS rate speed 倍速'],
    ['ttsPitch', '声音音调', 'TTS pitch'],
    ['speechPreview', '测试发音', '试听 TTS sample'],
  ],
  focus: [
    ['focusRulerEnabled', '阅读标尺', '尺 ruler'],
    ['focusRulerHeight', '阅读带高度', 'ruler height'],
    ['focusRulerDimOpacity', '遮罩暗度', 'ruler opacity'],
    ['bionicEmphasisEnabled', '仿生强调', 'bionic 加粗'],
    ['spoilerFreeToc', '无剧透目录', 'spoiler-free toc'],
    ['ambientSoundType', '环境音景', 'ambient 白噪音 粉红噪音 布朗噪音 柔和雨声'],
    ['ambientSoundVolume', '环境音量', 'ambient volume'],
    ['enableGamepad', '蓝牙手柄翻页', 'Bluetooth gamepad'],
  ],
  shortcuts: [['about', '关于 LumiRead', '版本 Saga version']],
  data: [
    ['storage', '本地存储', 'IndexedDB space 容量 配额'],
    ['exportBackup', '导出全库备份', 'backup export'],
    ['restoreBackup', '从备份文件还原', 'backup import restore 合并 覆盖'],
  ],
  extensions: [
    ['pluginList', '插件', '扩展 plugin'],
    ['networkEnabled', '联网', '扩展 网络 network'],
    ['networkDisclaimer', '免责声明', '联网 同意 consent'],
    ['pluginCredentials', '凭证', '联网 密钥 API Key'],
    ['pluginImport', '导入配置', '联网 配置包 JSON YAML'],
    ['networkAudit', '外连审计', '联网 审计 日志 audit'],
  ],
  updates: [
    ['updateStatus', '当前版本与同步状态', '软件更新 检查 版本 SHA install'],
    ['updateBranch', '更新通道与分支选择', '软件更新 branch main dev EXP 预览'],
    ['updateChangelog', '提交变更日志', '软件更新 commit compare changelog'],
    ['updateAutoCheck', '启动时自动检查更新', '软件更新 自动 auto'],
    ['updateCheckIntervalHours', '自动检查频率', '软件更新 时间 间隔 interval'],
    ['updateMirrorBaseUrl', '网络镜像', '软件更新 mirror HTTPS GitHub 令牌 PAT'],
  ],
} as const;

export type SettingsTab = keyof typeof SETTINGS_SECTIONS;

export function canShowUpdateSettings(): boolean {
  return typeof window !== 'undefined' && Boolean(window.electronAPI?.checkForUpdates);
}

interface SearchEntry {
  tab: SettingsTab;
  target: string;
  label: string;
  terms: string;
}

function isSettingsField(target: string): target is keyof ReaderSettings {
  return target === 'ttsVoice' || Object.hasOwn(DEFAULT_SETTINGS, target);
}

export function getSettingsTabDefaults(
  tab: SettingsTab,
  settings: ReaderSettings,
): Partial<ReaderSettings> {
  if (tab === 'extensions') return {};
  const patch: Partial<ReaderSettings> = {};
  for (const [target] of SETTINGS_SECTIONS[tab]) {
    if (isSettingsField(target)) Object.assign(patch, { [target]: DEFAULT_SETTINGS[target] });
  }
  return isEqualSettings(settings, { ...settings, ...patch }) ? {} : patch;
}

export function shortcutTarget(label: string): string {
  return `shortcut-${label}`;
}

export function searchSettings(
  query: string,
  includeUpdates = canShowUpdateSettings(),
): SearchEntry[] {
  const tokens = query.toLowerCase().trim().split(/\s+/).filter(Boolean);
  if (!tokens.length) return [];
  const entries: SearchEntry[] = [
    ...(Object.keys(SETTINGS_SECTIONS) as SettingsTab[])
      .filter(tab => tab !== 'updates' || includeUpdates)
      .flatMap(tab =>
        SETTINGS_SECTIONS[tab].map(([target, label, terms]) => ({ tab, target, label, terms })),
      ),
    ...READER_SHORTCUTS.map(({ label, keys }): SearchEntry => ({
      tab: 'shortcuts',
      target: shortcutTarget(label),
      label,
      terms: keys.join(' '),
    })),
  ];
  return entries.filter(({ label, terms }) =>
    tokens.every(token => `${label} ${terms}`.toLowerCase().includes(token)),
  );
}
