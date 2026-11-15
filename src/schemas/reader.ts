import { z } from 'zod';
import { Bookmark, BookMetadata, Highlight, ReaderSettings } from '../types/reader';

// settings 字段各自独立校验：parseSettings 据此按字段回退，避免单字段
// 损坏就丢弃全部用户设置（C-68）。settingsSchema 继续由同一份字段定义构建。
const settingsFieldSchemas = {
  theme: z.enum(['paper', 'sepia', 'dark', 'forest', 'amber']).optional(),
  fontFamily: z.enum(['sans', 'serif', 'mono', 'kaiti']).optional(),
  fontSize: z.number().min(12).max(36).optional(),
  lineHeight: z.number().min(1.2).max(2.5).optional(),
  letterSpacing: z.number().min(0).max(4).optional(),
  paragraphSpacing: z.number().min(0.5).max(2.5).optional(),
  maxWidth: z.number().min(600).max(1400).optional(),
  textAlign: z.enum(['left', 'justify']).optional(),
  readingMode: z.enum(['scroll', 'paginated']).optional(),
  enableMermaid: z.boolean().optional(),
  txtHeuristicUnwrap: z.boolean().optional(),
  cjkCornerQuotes: z.boolean().optional(),
  spoilerFreeToc: z.boolean().optional(),
  ttsRate: z.number().min(0.5).max(2.5).optional(),
  ttsPitch: z.number().min(0.5).max(1.5).optional(),
  ttsVoice: z.string().optional(),
};

export const settingsSchema = z.object(settingsFieldSchemas).passthrough();

export const bookMetadataSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    author: z.string().optional(),
    description: z.string().optional(),
    sourcePath: z.string().optional(),
    sourceToken: z.string().optional(),
    contentFingerprint: z.string().optional(),
    format: z.enum(['markdown', 'epub', 'txt']),
    fileSize: z.number(),
    coverUrl: z.string().optional(),
    addedAt: z.number(),
    lastReadAt: z.number(),
    readingProgress: z.number().min(0).max(100),
    totalChapters: z.number().optional(),
    currentChapterIndex: z.number().optional(),
    currentLocation: z.string().optional(),
    wordCount: z.number().optional(),
  })
  .passthrough();

export const highlightSchema = z
  .object({
    id: z.string(),
    bookId: z.string(),
    // B-28：高亮文本上限 10000 字符，与划词入口的预算一致；note 不设上限。
    text: z.string().max(10000),
    color: z.enum(['yellow', 'green', 'blue', 'pink', 'purple']),
    note: z.string().optional(),
    chapterHref: z.string().optional(),
    targetId: z.string().optional(),
    occurrenceIndex: z.number().optional(),
    range: z
      .object({
        startOffset: z.number().optional(),
        endOffset: z.number().optional(),
        occurrenceIndex: z.number().optional(),
        containerId: z.string().optional(),
      })
      .optional(),
    createdAt: z.number(),
  })
  .passthrough();

export const bookmarkSchema = z
  .object({
    id: z.string(),
    bookId: z.string(),
    title: z.string(),
    chapterTitle: z.string().optional(),
    location: z.string(),
    chapterIndex: z.number().optional(),
    chapterLocalPercent: z.number().optional(),
    createdAt: z.number(),
  })
  .passthrough();

type SettingsFieldKey = keyof typeof settingsFieldSchemas;

function isSettingsFieldKey(key: string): key is SettingsFieldKey {
  return Object.prototype.hasOwnProperty.call(settingsFieldSchemas, key);
}

/**
 * 按字段校验 settings（C-68）：输入不是对象时返回 {}；仅校验输入对象自身存在且
 * 属于 ReaderSettings 的键，非法字段丢弃并逐个告警，合法字段保留。未知键忽略。
 */
export function parseSettings(value: unknown): Partial<ReaderSettings> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return {};
  }

  const input = value as Record<string, unknown>;
  const parsedSettings: Record<string, unknown> = {};

  for (const key of Object.keys(input)) {
    if (!Object.prototype.hasOwnProperty.call(input, key)) continue;
    if (!isSettingsFieldKey(key)) continue;

    const parsedField = settingsFieldSchemas[key].safeParse(input[key]);
    if (!parsedField.success) {
      console.warn('settings: dropped invalid field', key);
      continue;
    }

    parsedSettings[key] = parsedField.data;
  }

  return parsedSettings as Partial<ReaderSettings>;
}

export function parseBookMetadata(value: unknown): BookMetadata | null {
  const result = bookMetadataSchema.safeParse(value);
  return result.success ? (result.data as BookMetadata) : null;
}

export function parseHighlight(value: unknown): Highlight | null {
  const result = highlightSchema.safeParse(value);
  return result.success ? (result.data as Highlight) : null;
}

export function parseBookmark(value: unknown): Bookmark | null {
  const result = bookmarkSchema.safeParse(value);
  return result.success ? (result.data as Bookmark) : null;
}
