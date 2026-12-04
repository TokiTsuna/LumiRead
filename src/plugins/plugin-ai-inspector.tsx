import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { m3eButton } from '@/components/ui/m3e';
import { useReaderSelector } from '@/hooks/useReader';
import { getCachedChapterPlainText } from '@/services/search';
import { shallowEqual, useStoreSelector } from '@/state/createStore';
import { getTextChapterRange } from '@/utils/documentStream';
import { SEARCH_BLOCK_SEPARATOR } from '@/utils/protectTokens';
import type { LumiPluginHost } from './registry';
import { createAIStore } from './plugin-ai-store';
import { sanitizeAiMarkdown } from './plugin-ai-markdown';

export function PluginAiInspector({ host }: { host: LumiPluginHost }): ReactNode {
  const { bookId, md, epub, index, activeTocId, openSequence } = useReaderSelector(
    state => ({
      bookId: state.currentBook?.id,
      md: state.mdParseResult,
      epub: state.epubParseResult,
      index: state.currentChapterIndex,
      activeTocId: state.activeTocId,
      openSequence: state.openSequence,
    }),
    shallowEqual,
  );
  const textHeading = epub ? null : activeTocId;
  const read = useCallback(
    async (signal: AbortSignal): Promise<string> => {
      if (epub && bookId) {
        const entry = epub.chapters[index];
        const active = epub.activeChapter;
        const chapter = active && active.id === entry?.id ? active : entry;
        if (chapter?.htmlContent) return getCachedChapterPlainText(chapter, bookId);
        const options = { priority: 'background', signal } as const;
        const plain = await epub.session?.readChapterText(index, options);
        if (plain != null) return plain;
        const fallback = await epub.session?.readChapter(index, { ...options, resources: false });
        return fallback ? getCachedChapterPlainText(fallback, bookId) : '';
      }
      if (!md) return '';
      const { start, end } = getTextChapterRange(md.searchText, md.searchHeadings, textHeading);
      return md.searchText.slice(start, end);
    },
    [bookId, epub, index, md, textHeading],
  );
  return (
    <ChapterSummary
      key={`${bookId}:${openSequence}:${epub ? index : activeTocId}`}
      host={host}
      read={read}
    />
  );
}

function ChapterSummary({
  host,
  read,
}: {
  host: LumiPluginHost;
  read: (signal: AbortSignal) => Promise<string>;
}): ReactNode {
  const [ai] = useState(createAIStore);
  const [source, setSource] = useState<{ text: string; excerpt: boolean }>();
  const [error, setError] = useState('');
  const answer = useStoreSelector(ai.store, state => state);
  useEffect(() => {
    const controller = new AbortController();
    const signal = AbortSignal.any([controller.signal, host.signal]);
    void read(signal)
      .then(value => {
        if (!signal.aborted)
          setSource({
            text: value.slice(0, 24_000).replaceAll(SEARCH_BLOCK_SEPARATOR, '\n').trim(),
            excerpt: value.length > 24_000,
          });
      })
      .catch(() => {
        if (!signal.aborted) setError('无法读取当前章节。');
      });
    return () => {
      controller.abort();
      ai.stop();
    };
  }, [ai, host, read]);
  return (
    <div className="space-y-3">
      <p className="break-all text-xs">
        {host.config.origin} · {host.config.model}
      </p>
      {source ? (
        <p className="text-xs">
          {source.text.length
            ? `将发送当前章节${source.excerpt ? '开头片段' : '正文'}（${source.text.length} 字符）。`
            : '当前章节没有可摘要的正文。'}
        </p>
      ) : error ? null : (
        <p>正在读取当前章节…</p>
      )}
      {source?.text ? (
        <details>
          <summary>预览发送文本</summary>
          <pre className="max-h-32 overflow-auto whitespace-pre-wrap break-words text-xs">
            {source.text}
          </pre>
        </details>
      ) : null}
      {answer.text ? (
        <div
          className="break-words"
          dangerouslySetInnerHTML={{ __html: sanitizeAiMarkdown(answer.text) }}
        />
      ) : null}
      {error || answer.error ? <p role="alert">{error || answer.error}</p> : null}
      {answer.phase === 'streaming' ? (
        <button type="button" className={m3eButton({ size: 'sm' })} onClick={ai.cancel}>
          停止生成
        </button>
      ) : (
        <button
          type="button"
          disabled={!source?.text}
          className={m3eButton({ size: 'sm' })}
          onClick={() =>
            source &&
            void ai.start(host.network.request, {
              operationId: 'summarize',
              input: { chapterText: source.text },
            })
          }
        >
          发送并生成摘要
        </button>
      )}
    </div>
  );
}
