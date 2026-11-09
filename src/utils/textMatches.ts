interface MatchNode {
  edges: Map<string, number>;
  failure: number;
  outputLink: number;
  patterns: number[];
}

// Match RegExp /i without /u: multi-character uppercase conversions and
// non-ASCII characters folding to ASCII must remain distinct (e.g. ı, ſ).
function canonicalUnit(unit: string): string {
  const upper = unit.toUpperCase();
  return upper.length !== 1 || (unit.charCodeAt(0) >= 128 && upper.charCodeAt(0) < 128)
    ? unit
    : upper;
}

/**
 * B-28: hard cap (UTF-16 code units, after whitespace normalization) for a
 * single highlight/search pattern. The Aho-Corasick trie allocates one Map node
 * per character, so an unbounded highlight text (e.g. a 100k-char accidental
 * selection persisted into IndexedDB) would rebuild a huge trie on every
 * injection. Longer patterns are skipped with one aggregated warning; the
 * `lengths[pattern]` indexing and per-pattern occurrence semantics stay intact
 * (the skipped pattern simply never matches).
 */
export const MAX_MATCH_PATTERN_LENGTH = 10_000;

/** Aho-Corasick matching with whitespace runs treated as one space. Offsets
 * refer to the original UTF-16 corpus. Each pattern retains RegExp's own
 * non-overlapping occurrence order; different patterns can overlap freely.
 */
export function forEachTextMatch(
  corpus: string,
  targets: string[],
  onMatch: (pattern: number, start: number, end: number) => void,
): void {
  const newNode = (): MatchNode => ({ edges: new Map(), failure: 0, outputLink: 0, patterns: [] });
  const nodes: MatchNode[] = [newNode()];
  const lengths: number[] = [];
  let maxLength = 0;
  let skippedPatterns = 0;
  targets.forEach((target, pattern) => {
    const normalized = target.replace(/\s+/g, ' ');
    lengths.push(normalized.length);
    if (!normalized) return;
    if (normalized.length > MAX_MATCH_PATTERN_LENGTH) {
      skippedPatterns++;
      return;
    }
    maxLength = Math.max(maxLength, normalized.length);
    let state = 0;
    for (let i = 0; i < normalized.length; i++) {
      const unit = canonicalUnit(normalized[i]);
      let next = nodes[state].edges.get(unit);
      if (next === undefined) {
        next = nodes.length;
        nodes[state].edges.set(unit, next);
        nodes.push(newNode());
      }
      state = next;
    }
    nodes[state].patterns.push(pattern);
  });
  if (skippedPatterns > 0) {
    // Aggregated warning: one line per injection, never one per pattern.
    console.warn(
      `[LumiRead textMatches] Skipped ${skippedPatterns} pattern(s) longer than ${MAX_MATCH_PATTERN_LENGTH} characters to bound match memory`,
    );
  }
  if (!maxLength) return;

  const queue = [...nodes[0].edges.values()];
  for (let i = 0; i < queue.length; i++) {
    const state = queue[i];
    for (const [unit, next] of nodes[state].edges) {
      let failure = nodes[state].failure;
      while (failure && !nodes[failure].edges.has(unit)) failure = nodes[failure].failure;
      const fallback = nodes[failure].edges.get(unit) ?? 0;
      nodes[next].failure = fallback;
      nodes[next].outputLink = nodes[fallback].patterns.length
        ? fallback
        : nodes[fallback].outputLink;
      queue.push(next);
    }
  }

  // Only the last longest-pattern positions are needed; no full-corpus copy
  // or offset objects are retained during matching.
  const starts = new Int32Array(maxLength);
  const nextAllowed = new Int32Array(targets.length);
  let state = 0;
  let normalizedOffset = 0;
  for (let offset = 0; offset < corpus.length;) {
    const start = offset;
    let unit = corpus[offset++];
    if (/\s/.test(unit)) {
      while (offset < corpus.length && /\s/.test(corpus[offset])) offset++;
      unit = ' ';
    } else {
      unit = canonicalUnit(unit);
    }
    starts[normalizedOffset % maxLength] = start;
    while (state && !nodes[state].edges.has(unit)) state = nodes[state].failure;
    state = nodes[state].edges.get(unit) ?? 0;
    for (let output = state; output; output = nodes[output].outputLink) {
      for (const pattern of nodes[output].patterns) {
        const matchStart = starts[(normalizedOffset - lengths[pattern] + 1) % maxLength];
        if (matchStart < nextAllowed[pattern]) continue;
        nextAllowed[pattern] = offset;
        onMatch(pattern, matchStart, offset);
      }
    }
    normalizedOffset++;
  }
}

export interface CorpusMatch {
  /** UTF-16 offset of the first matched character in the original corpus. */
  start: number;
  /** UTF-16 offset one past the last matched character in the original corpus. */
  end: number;
}

/**
 * C-16: shared single-query scanner used by BOTH searchDocument counting and
 * search-mark injection, so result counts and `data-search-index` can never
 * drift. It uses the exact same semantics as forEachTextMatch (and therefore the
 * injection side): RegExp-/i-equivalent canonical folding (non-ASCII characters
 * that fold to ASCII stay distinct, multi-char uppercase conversions stay
 * distinct), whitespace runs normalized to one space for comparison while
 * offsets stay in original corpus coordinates, and RegExp-style non-overlapping
 * advancing. The query is trimmed; an empty query yields no matches.
 */
export function forEachCorpusMatch(
  corpus: string,
  query: string,
  onMatch: (start: number, end: number) => void,
): void {
  const trimmedQuery = query.trim();
  if (!trimmedQuery) return;
  forEachTextMatch(corpus, [trimmedQuery], (_pattern, start, end) => onMatch(start, end));
}

/** Convenience array-returning wrapper over forEachCorpusMatch (tests/diagnostics). */
export function findMatchesInCorpus(corpus: string, query: string): CorpusMatch[] {
  const matches: CorpusMatch[] = [];
  forEachCorpusMatch(corpus, query, (start, end) => matches.push({ start, end }));
  return matches;
}

