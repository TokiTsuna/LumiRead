import { z } from 'zod';
import { BACKUP_SCHEMA_VERSION } from '../../shared/schemaVersions';

export const DEFAULT_M3E_SEED = '#6750a4';
export const hexColorSchema = z.string().regex(/^#[a-f\d]{6}$/i);
export const ambientSoundTypeSchema = z.enum(['off', 'white', 'pink', 'brown', 'rain']);
export type AmbientSoundType = z.infer<typeof ambientSoundTypeSchema>;

// settings 字段各自独立校验：parseSettings 据此按字段回退，避免单字段
// 损坏就丢弃全部用户设置（C-68）。settingsSchema 继续由同一份字段定义构建。
const settingsFieldSchemas = {
  theme: z.enum(['paper', 'sepia', 'dark', 'forest', 'amber']),
  fontFamily: z.enum(['sans', 'serif', 'mono', 'kaiti']),
  fontSize: z.number().min(12).max(36),
  lineHeight: z.number().min(1.2).max(2.5),
  letterSpacing: z.number().min(0).max(4),
  paragraphSpacing: z.number().min(0.5).max(2.5),
  maxWidth: z.number().min(600).max(1400),
  textAlign: z.enum(['left', 'justify']),
  readingMode: z.enum(['scroll', 'paginated']),
  enableMermaid: z.boolean(),
  mermaidLook: z.enum(['classic', 'handDrawn']).optional(),
  showCodeLineNumbers: z.boolean().optional(),
  m3eDynamicEnabled: z.boolean().optional(),
  m3eFollowCover: z.boolean().optional(),
  m3eSeed: hexColorSchema.optional(),
  scriptConversion: z.enum(['off', 't2s', 's2t']).optional(),
  writingMode: z.enum(['horizontal-tb', 'vertical-rl']).optional(),
  textReplaceRules: z
    .array(z.object({ find: z.string().min(1).max(64), replace: z.string(), enabled: z.boolean() }))
    .max(100)
    .optional(),
  txtHeuristicUnwrap: z.boolean().optional(),
  cjkCornerQuotes: z.boolean().optional(),
  spoilerFreeToc: z.boolean().optional(),
  focusRulerEnabled: z.boolean().optional(),
  focusRulerHeight: z.number().min(24).max(160).optional(),
  focusRulerDimOpacity: z.number().min(0).max(0.85).optional(),
  bionicEmphasisEnabled: z.boolean().optional(),
  ambientSoundType: ambientSoundTypeSchema.optional(),
  ambientSoundVolume: z.number().min(0).max(1).optional(),
  enableGamepad: z.boolean().optional(),
  readingSpeedCpm: z.int().min(100).max(1000),
  ttsRate: z.number().min(0.5).max(2.5),
  ttsPitch: z.number().min(0.5).max(1.5),
  ttsVoice: z.string().optional(),
};

export const readerSettingsSchema = z.object(settingsFieldSchemas);
export const settingsSchema = readerSettingsSchema.partial();
export type ReaderSettings = z.infer<typeof readerSettingsSchema>;
export type ThemeMode = ReaderSettings['theme'];
export type MermaidLook = NonNullable<ReaderSettings['mermaidLook']>;
export type FontFamily = ReaderSettings['fontFamily'];
export type ReadingMode = ReaderSettings['readingMode'];

export const coverUrlSchema = z
  .string()
  .max(40_000)
  .regex(
    /^data:image\/(?:webp|jpeg|png);base64,(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=|[A-Za-z0-9+/]{4})$/,
  );

export const isoDateSchema = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine(value => {
    const [year, month, day] = value.split('-').map(Number);
    const date = new Date(Date.UTC(year, month - 1, day));
    return (
      date.getUTCFullYear() === year &&
      date.getUTCMonth() === month - 1 &&
      date.getUTCDate() === day
    );
  }, '日期无效');

export const bookMetadataSchema = z.object({
  id: z.string(),
  title: z.string(),
  author: z.string().optional(),
  description: z.string().optional(),
  sourcePath: z.string().optional(),
  sourceToken: z.string().optional(),
  contentFingerprint: z.string().optional(),
  format: z.enum(['markdown', 'epub', 'txt', 'html']),
  fileSize: z.number(),
  coverUrl: coverUrlSchema.optional(),
  tags: z.array(z.string().max(40)).max(20).optional(),
  series: z.string().trim().min(1).max(120).optional(),
  seriesIndex: z.number().finite().nonnegative().optional(),
  targetFinishDate: isoDateSchema.optional(),
  readingStatus: z.enum(['unread', 'reading', 'finished']).optional(),
  pinned: z.boolean().optional(),
  addedAt: z.number(),
  lastReadAt: z.number(),
  readingProgress: z.number().min(0).max(100),
  totalChapters: z.number().optional(),
  currentChapterIndex: z.number().optional(),
  currentLocation: z.string().optional(),
  wordCount: z.number().optional(),
  totalReadingSeconds: z.number().nonnegative().optional(),
  finishedAt: z.int().nonnegative().optional(),
});

export const highlightSchema = z.object({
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
});

export const bookmarkSchema = z.object({
  id: z.string(),
  bookId: z.string(),
  title: z.string(),
  chapterTitle: z.string().optional(),
  location: z.string(),
  chapterIndex: z.number().optional(),
  chapterLocalPercent: z.number().optional(),
  createdAt: z.number(),
});

// Old v3 records and backup files can contain transient or remote cover URLs.
// Discard those covers on read while keeping the book and its annotations.
const readableBookMetadataSchema = bookMetadataSchema.extend({
  coverUrl: coverUrlSchema.optional().catch(undefined),
});

export const libraryBackupSchema = z.object({
  schemaVersion: z.literal(BACKUP_SCHEMA_VERSION),
  exportedAt: z.iso.datetime(),
  books: z.array(readableBookMetadataSchema),
  highlights: z.array(highlightSchema),
  bookmarks: z.array(bookmarkSchema),
  settings: settingsSchema.optional(),
});
export type LibraryBackup = z.infer<typeof libraryBackupSchema>;

export type BookMetadata = z.infer<typeof bookMetadataSchema>;
export type ReadingStatus = NonNullable<BookMetadata['readingStatus']>;
export const bookMetadataPatchSchema = bookMetadataSchema
  .pick({
    title: true,
    author: true,
    tags: true,
    series: true,
    seriesIndex: true,
    targetFinishDate: true,
    readingStatus: true,
    pinned: true,
    coverUrl: true,
  })
  .extend({ title: z.string().trim().min(1) })
  .partial()
  .strict();
export type BookMetadataPatch = z.infer<typeof bookMetadataPatchSchema>;
export const bookDataSchema = bookMetadataSchema.extend({
  rawContent: z.string().optional(),
  epubBlob: z.instanceof(Blob).optional(),
});
export type BookData = z.infer<typeof bookDataSchema>;
export type BookFormat = BookMetadata['format'];
export type Highlight = z.infer<typeof highlightSchema>;
export type HighlightRange = NonNullable<Highlight['range']>;
export type Bookmark = z.infer<typeof bookmarkSchema>;

export const stagedBookProgressSchema = z.object({
  bookId: z.string(),
  progress: z.number().min(0).max(100),
  updatedAt: z.number().nonnegative(),
  currentLocation: z.string().optional().catch(undefined),
  chapterIndex: z.int().nonnegative().optional().catch(undefined),
});
export type StagedBookProgress = z.infer<typeof stagedBookProgressSchema>;
export type PendingProgressSnapshot = Omit<StagedBookProgress, 'updatedAt'>;

export const bookSourceRefSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('local'), path: z.string().min(1), token: z.string().min(1) }),
  z.object({ kind: z.literal('cached') }),
]);
export type BookSourceRef = z.infer<typeof bookSourceRefSchema>;

type SettingsFieldKey = keyof typeof settingsFieldSchemas;

function isSettingsFieldKey(key: string): key is SettingsFieldKey {
  return Object.hasOwn(settingsFieldSchemas, key);
}

const settingsKeys = Object.keys(settingsFieldSchemas).filter(isSettingsFieldKey);
const settingsComparisonDefaults: Partial<ReaderSettings> = {
  showCodeLineNumbers: false,
  m3eDynamicEnabled: false,
  m3eFollowCover: false,
  m3eSeed: DEFAULT_M3E_SEED,
  scriptConversion: 'off',
  writingMode: 'horizontal-tb',
  textReplaceRules: [],
  txtHeuristicUnwrap: true,
  cjkCornerQuotes: false,
  spoilerFreeToc: false,
  focusRulerEnabled: false,
  focusRulerHeight: 48,
  focusRulerDimOpacity: 0.35,
  bionicEmphasisEnabled: false,
  ambientSoundType: 'off',
  ambientSoundVolume: 0.25,
  enableGamepad: true,
};

export function equalTextRules(
  a: ReaderSettings['textReplaceRules'],
  b: ReaderSettings['textReplaceRules'],
): boolean {
  return (
    a === b ||
    ((a?.length ?? 0) === (b?.length ?? 0) &&
      (a ?? []).every(
        (rule, i) =>
          rule.find === b?.[i].find &&
          rule.replace === b[i].replace &&
          rule.enabled === b[i].enabled,
      ))
  );
}

export function isEqualSettings(a: ReaderSettings, b: ReaderSettings): boolean {
  return settingsKeys.every(key =>
    key === 'textReplaceRules'
      ? equalTextRules(a[key], b[key])
      : (a[key] ?? settingsComparisonDefaults[key]) === (b[key] ?? settingsComparisonDefaults[key]),
  );
}

export function parseSettings(value: unknown): Partial<ReaderSettings> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};

  const validFields = Object.fromEntries(
    Object.entries(value).filter(([key, field]) => {
      if (!isSettingsFieldKey(key)) return false;
      if (settingsFieldSchemas[key].safeParse(field).success) return true;
      console.warn('settings: dropped invalid field', key);
      return false;
    }),
  );
  return settingsSchema.parse(validFields);
}

export function parseBookMetadata(value: unknown): BookMetadata | null {
  const result = readableBookMetadataSchema.safeParse(value);
  if (!result.success) return null;
  const { coverUrl, ...metadata } = result.data;
  return coverUrl === undefined ? metadata : { ...metadata, coverUrl };
}

export function parseHighlight(value: unknown): Highlight | null {
  const result = highlightSchema.safeParse(value);
  return result.success ? result.data : null;
}

export function parseBookmark(value: unknown): Bookmark | null {
  const result = bookmarkSchema.safeParse(value);
  return result.success ? result.data : null;
}
