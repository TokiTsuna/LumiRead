import { z } from 'zod';
import { Bookmark, BookMetadata, Highlight, ReaderSettings } from '../types/reader';

export const settingsSchema = z
  .object({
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
    ttsRate: z.number().min(0.5).max(2.5).optional(),
    ttsPitch: z.number().min(0.5).max(1.5).optional(),
    ttsVoice: z.string().optional(),
  })
  .passthrough();

export const bookMetadataSchema = z
  .object({
    id: z.string(),
    title: z.string(),
    author: z.string().optional(),
    description: z.string().optional(),
    sourcePath: z.string().optional(),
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
    text: z.string(),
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

export function parseSettings(value: unknown): Partial<ReaderSettings> {
  const result = settingsSchema.safeParse(value);
  return result.success ? result.data : {};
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
