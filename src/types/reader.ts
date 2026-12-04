import type { BookMetadata, HighlightRange, ThemeMode } from '@/schemas/reader';
import type { EpubParseResult } from '@/services/epubParser';
import type { MarkdownParseResult } from '@/services/markdownParser';

export type {
  BookData,
  BookFormat,
  Bookmark,
  BookMetadata,
  BookMetadataPatch,
  BookSourceRef,
  FontFamily,
  Highlight,
  HighlightRange,
  ReaderSettings,
  ReadingStatus,
  ReadingMode,
  ThemeMode,
} from '@/schemas/reader';

export type SidebarTab = 'toc' | 'library' | 'search' | 'highlights' | 'bookmarks' | 'vault';

export interface ThemeConfig {
  id: ThemeMode;
  name: string;
  desc: string;
  bg: string;
  text: string;
  border: string;
}

export const THEME_CONFIGS: ThemeConfig[] = [
  {
    id: 'paper',
    name: '纸白日间',
    desc: '经典白纸，清晰高对比',
    bg: 'bg-[#fdfbf7]',
    text: 'text-[#1c1917]',
    border: 'border-[#e7e5e4]',
  },
  {
    id: 'sepia',
    name: '羊皮纸',
    desc: '暖色柔和，呵护双眼',
    bg: 'bg-[#f4ecd8]',
    text: 'text-[#3d3425]',
    border: 'border-[#d8ceb6]',
  },
  {
    id: 'dark',
    name: '暗夜深空',
    desc: '深色省电，夜间舒适',
    bg: 'bg-[#09090b]',
    text: 'text-[#fafafa]',
    border: 'border-[#27272a]',
  },
  {
    id: 'forest',
    name: '森林静谧',
    desc: '墨绿雅致，静心沉浸',
    bg: 'bg-[#0b1310]',
    text: 'text-[#ecfdf5]',
    border: 'border-[#1f352c]',
  },
  {
    id: 'amber',
    name: '暮光琥珀',
    desc: '暖棕复古，沉静温和',
    bg: 'bg-[#14100d]',
    text: 'text-[#fef3c7]',
    border: 'border-[#3d3126]',
  },
];

export interface TocItem {
  id: string;
  title: string;
  level: number;
  href?: string; // For EPUB: path to chapter
  hash?: string; // For EPUB: anchor/fragment
  targetId?: string; // For Markdown: element ID
  children?: TocItem[];
}

export type ChapterChangeSource = 'user' | 'tts';
export type TextBookMetadata = BookMetadata & { format: 'markdown' | 'txt' | 'html' };
export type EpubBookMetadata = BookMetadata & { format: 'epub' };

export type ActiveDocument =
  | { kind: 'unavailable'; book: BookMetadata }
  | { kind: 'text'; book: TextBookMetadata; result: MarkdownParseResult; chapterIndex: number }
  | ({
      kind: 'epub';
      book: EpubBookMetadata;
      result: EpubParseResult;
      chapterIndex: number;
      chapterChangeSource: ChapterChangeSource;
    } & (
      | { chapterState: 'loading' }
      | { chapterState: 'ready' }
      | { chapterState: 'error'; error: unknown }
    ));

export interface EpubChapter {
  id: string;
  title: string;
  href: string;
  htmlContent: string;
  /** B-02 filtered chapter CSS, kept outside the search/highlight HTML corpus. */
  scopedCss?: string;
  order: number;
  /** Stable progress estimate for indexed chapters; never used for security budgets. */
  estimatedBytes?: number;
}

export interface TextSelectionData {
  sourceText?: string;
  text: string;
  rect: DOMRect;
  targetId?: string;
  chapterHref?: string;
  occurrenceIndex?: number;
  range?: HighlightRange;
  readContext?: () => { before: string; after: string };
}

export interface SearchMatch {
  id: string;
  chapterIndex?: number;
  chapterTitle?: string;
  targetId?: string;
  snippet: string;
  snippetMatch?: { start: number; end: number };
  matchIndex: number;
  rawText: string;
}
