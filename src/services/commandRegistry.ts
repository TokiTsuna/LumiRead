export interface CommandEntry {
  id: string;
  kind: 'command' | 'outline' | 'book';
  label: string;
  keywords?: readonly string[];
  run(): void | Promise<void>;
}

function normalize(text: string): string {
  return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function score(text: string, query: string): number {
  const candidate = normalize(text);
  if (candidate === query) return 1000;
  if (candidate.startsWith(query)) return 500;
  const offset = candidate.indexOf(query);
  if (offset >= 0) return 300 - Math.min(offset, 100);

  let end = -1;
  for (const character of query) {
    end = candidate.indexOf(character, end + 1);
    if (end < 0) return 0;
    end += character.length - 1;
  }
  return 100 - Math.min(end + 1 - query.length, 90);
}

export function searchCommands(
  entries: readonly CommandEntry[],
  rawQuery: string,
  limit = 50,
): CommandEntry[] {
  const input = normalize(rawQuery);
  const kind = input.startsWith('>')
    ? 'command'
    : input.startsWith('#')
      ? 'outline'
      : input.startsWith('@')
        ? 'book'
        : undefined;
  const query = kind ? input.slice(1).trimStart() : input;
  const candidates = kind ? entries.filter(entry => entry.kind === kind) : entries;
  if (!query) return candidates.slice(0, limit);

  return candidates
    .map(entry => ({
      entry,
      score: Math.max(
        score(entry.label, query),
        ...(entry.keywords ?? []).map(keyword => score(keyword, query) * 0.9),
      ),
    }))
    .filter(match => match.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(match => match.entry);
}
