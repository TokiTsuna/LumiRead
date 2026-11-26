import { z } from 'zod';
import type { SearchOptions } from '@/utils/textMatches';

const KEY = 'lumiread:search-history';
const LIMIT = 20;
const entrySchema = z.object({
  query: z.string().min(1).max(10_000),
  options: z.object({
    caseSensitive: z.boolean().optional(),
    wholeWord: z.boolean().optional(),
    regex: z.boolean().optional(),
    scope: z.enum(['book', 'chapter']).optional(),
  }),
});
const historySchema = z.array(entrySchema).max(LIMIT);
export type SearchHistoryEntry = z.infer<typeof entrySchema>;

export function loadSearchHistory(): SearchHistoryEntry[] {
  if (typeof window === 'undefined') return [];
  try {
    const value: unknown = JSON.parse(window.localStorage?.getItem(KEY) ?? '[]');
    return historySchema.safeParse(value).data ?? [];
  } catch (error) {
    console.warn('LumiRead search: failed to load search history', error);
    return [];
  }
}

export function rememberSearch(query: string, options: SearchOptions): SearchHistoryEntry[] {
  const history = loadSearchHistory();
  const entry = entrySchema.safeParse({ query, options });
  if (!entry.success) return history;
  const next = [entry.data, ...history.filter(item => item.query !== query)].slice(0, LIMIT);
  if (typeof window === 'undefined') return next;
  try {
    window.localStorage?.setItem(KEY, JSON.stringify(next));
  } catch (error) {
    console.warn('LumiRead search: failed to save search history', error);
  }
  return next;
}
