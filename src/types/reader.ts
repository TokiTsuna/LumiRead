export type BookFormat = 'markdown' | 'epub' | 'txt';

export type ThemeMode = 'paper' | 'sepia' | 'dark' | 'forest' | 'amber';

export type FontFamily = 'sans' | 'serif' | 'mono' | 'kaiti';

export type ReadingMode = 'scroll' | 'paginated';

export interface TocItem {
  id: string;
  title: string;
  level: number;
  href?: string; // For EPUB: path to chapter or anchor
  targetId?: string; // For Markdown: element ID
  children?: TocItem[];
}

export interface BookMetadata {
  id: string;
  title: string;
  author?: string;
  description?: string;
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

export interface Highlight {
  id: string;
  bookId: string;
  text: string;
  color: 'yellow' | 'green' | 'blue' | 'pink' | 'purple';
  note?: string;
  chapterHref?: string;
  targetId?: string;
  createdAt: number;
}

export interface Bookmark {
  id: string;
  bookId: string;
  title: string;
  chapterTitle?: string;
  location: string; // scroll position percentage or chapter href
  createdAt: number;
}

export interface ReaderSettings {
  theme: ThemeMode;
  fontFamily: FontFamily;
  fontSize: number; // px
  lineHeight: number; // multiplier e.g. 1.75
  letterSpacing: number; // px
  paragraphSpacing: number; // rem
  maxWidth: number; // px e.g. 800
  textAlign: 'left' | 'justify';
  readingMode: ReadingMode;
  showLineNumbers: boolean;
  autoHideHeader: boolean;
  enableMermaid: boolean;
  ttsRate: number;
  ttsPitch: number;
  ttsVoice?: string;
}

export interface SearchMatch {
  chapterIndex?: number;
  chapterTitle?: string;
  targetId?: string;
  snippet: string;
  matchIndex: number;
  rawText: string;
}
