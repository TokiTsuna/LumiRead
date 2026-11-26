import { scanRegexCorpus, type SearchOptions } from '@/utils/textMatches';

interface ScanRequest {
  corpus: string;
  query: string;
  options: SearchOptions;
  budgetMs: number;
  maxMatches: number;
  blockBreaks?: readonly number[];
}

self.onmessage = ({ data }: MessageEvent<ScanRequest>) => {
  try {
    const { corpus, query, options, budgetMs, maxMatches, blockBreaks } = data;
    self.postMessage({
      result: scanRegexCorpus(corpus, query, options, budgetMs, maxMatches, blockBreaks),
    });
  } catch (error) {
    self.postMessage({ error: error instanceof Error ? error.message : String(error) });
  }
};
self.postMessage({});
