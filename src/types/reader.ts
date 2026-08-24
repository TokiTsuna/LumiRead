export type BookFormat = 'markdown' | 'epub' | 'txt';

export type ThemeMode = 'paper' | 'sepia' | 'dark' | 'forest' | 'amber';

export type FontFamily = 'sans' | 'serif' | 'mono' | 'kaiti';

export type ReadingMode = 'scroll' | 'paginated';

export type SidebarTab = 'toc' | 'library' | 'search' | 'highlights' | 'bookmarks';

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
    bg: 'bg-[#121214]',
    text: 'text-[#e2e8f0]',
    border: 'border-[#2e2e36]',
  },
  {
    id: 'forest',
    name: '森林静谧',
    desc: '墨绿雅致，静心沉浸',
    bg: 'bg-[#17221e]',
    text: 'text-[#e1ebe6]',
    border: 'border-[#2d3f38]',
  },
  {
    id: 'amber',
    name: '暮光琥珀',
    desc: '暖棕复古，沉静温和',
    bg: 'bg-[#1f1914]',
    text: 'text-[#f5ebe1]',
    border: 'border-[#3d322a]',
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

export interface BookMetadata {
  id: string;
  title: string;
  author?: string;
  description?: string;
  /** Optional absolute file path from the OS, used as a stable shelf identity (Electron only). */
  sourcePath?: string;
  format: BookFormat;
  fileSize: number;
  coverUrl?: string;
  addedAt: number;
  lastReadAt: number;
  readingProgress: number; // 0 to 100
  totalChapters?: number;
  currentChapterIndex?: number;
  currentLocation?: string; // scroll percent or chapter href/id
  wordCount?: number;
}

export interface BookData extends BookMetadata {
  rawContent?: string; // for markdown/txt
  epubBlob?: Blob; // for epub
}

export interface EpubChapter {
  id: string;
  title: string;
  href: string;
  htmlContent: string;
  order: number;
}

export interface HighlightRange {
  startOffset?: number;
  endOffset?: number;
  occurrenceIndex?: number;
  containerId?: string;
}

export interface Highlight {
  id: string;
  bookId: string;
  text: string;
  color: 'yellow' | 'green' | 'blue' | 'pink' | 'purple';
  note?: string;
  chapterHref?: string;
  targetId?: string;
  occurrenceIndex?: number;
  range?: HighlightRange;
  createdAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  title: string;
  chapterTitle?: string;
  location: string; // scroll position percentage or chapter href
  chapterIndex?: number;
  chapterLocalPercent?: number;
  createdAt: number;
}

export interface TextSelectionData {
  text: string;
  rect: DOMRect;
  targetId?: string;
  chapterHref?: string;
  occurrenceIndex?: number;
  range?: HighlightRange;
}

export interface ReaderSettings {
  theme: ThemeMode;
  fontFamily: FontFamily;
  fontSize: number; // px
  lineHeight: number; // multiplier e.g. 1.75
  letterSpacing: number; // px e.g. 0 to 4
  paragraphSpacing: number; // rem
  maxWidth: number; // px e.g. 800
  textAlign: 'left' | 'justify';
  readingMode: ReadingMode;
  enableMermaid: boolean;
  ttsRate: number;
  ttsPitch: number;
  ttsVoice?: string;
}

export interface SearchMatch {
  id: string;
  chapterIndex?: number;
  chapterTitle?: string;
  targetId?: string;
  snippet: string;
  matchIndex: number;
  rawText: string;
}
