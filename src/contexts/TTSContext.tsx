import { useProviderScope } from '@/hooks/useProviderScope';
import {
  createContext,
  use,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  type ReactNode,
} from 'react';
import { LegacyProgressBridge, ProgressStoreContext } from '@/contexts/ProgressContext';
import { ReaderContext, ReaderStoreContext } from '@/contexts/ReaderContext';
import { UIContext, UIStoreContext } from '@/contexts/UIContext';
import {
  createTtsController,
  type TTSContextType,
  type TtsReaderState,
} from '@/controllers/ttsController';
import { DEFAULT_SETTINGS } from '@/services/storage';
import { useStoreSelector } from '@/state/createStore';

export type { TTSContextType, TtsReadingPosition } from '@/controllers/ttsController';

type TtsScope = ReturnType<typeof createTtsController>;
export const TTSContext = createContext<TTSContextType | undefined>(undefined);
export const TTSStoreContext = createContext<TtsScope | undefined>(undefined);

const EMPTY_READER: TtsReaderState = {
  currentBook: null,
  mdParseResult: null,
  epubParseResult: null,
  currentChapterIndex: 0,
};

function TTSCompatibility({ scope, children }: { scope: TtsScope; children: ReactNode }) {
  const state = useStoreSelector(scope.store, current => current);
  const value = useMemo(() => ({ ...state, ...scope.actions }), [scope, state]);
  return <TTSContext.Provider value={value}>{children}</TTSContext.Provider>;
}

export function TTSProvider({ children }: { children: ReactNode }): ReactNode {
  const ui = useContext(UIStoreContext);
  const reader = useContext(ReaderStoreContext);
  const progress = useContext(ProgressStoreContext);
  const legacyUI = ui ? undefined : use(UIContext);
  const legacyReader = reader ? undefined : use(ReaderContext);
  const scope = useProviderScope(() => {
    let latest = { ui, reader, progress, legacyUI, legacyReader };
    let legacyProgress: number | undefined;
    const getReader = () => latest.reader?.getState() ?? latest.legacyReader ?? EMPTY_READER;
    const controller = createTtsController({
      getReader,
      getProgress: () =>
        latest.progress?.store.getState().currentPercent ??
        legacyProgress ??
        getReader().currentBook?.readingProgress ??
        0,
      getViewport: () =>
        latest.ui?.actions.getViewport() ?? latest.legacyUI?.getViewport?.() ?? null,
      updateSettings: settings => (latest.ui?.actions ?? latest.legacyUI)?.updateSettings(settings),
      selectChapter(index, source) {
        if (latest.reader) {
          latest.reader.actions.setCurrentChapterIndex(index, source);
        } else if (latest.legacyReader) {
          const state = latest.legacyReader;
          // Legacy setters accept only an index. Forward the explicit source at the call site.
          controller.syncLocation({
            ...state,
            currentChapterIndex: index,
            chapterChangeSource: source,
          });
          state.setCurrentChapterIndex?.(index, source);
        }
      },
    });
    return {
      ...controller,
      updateBindings(next: typeof latest) {
        latest = next;
        if (!next.reader) controller.syncLocation(next.legacyReader ?? EMPTY_READER);
        if (!next.ui) controller.syncSettings(next.legacyUI?.settings ?? DEFAULT_SETTINGS);
      },
      setLegacyProgress(value: number | undefined) {
        legacyProgress = value;
      },
    };
  });

  useLayoutEffect(() => {
    scope.updateBindings({ ui, reader, progress, legacyUI, legacyReader });
  }, [scope, ui, reader, progress, legacyUI, legacyReader]);

  useEffect(() => scope.start(), [scope]);
  useEffect(() => {
    if (!reader) return;
    const sync = () => scope.syncLocation(reader.getState());
    sync();
    return reader.store.subscribe(sync);
  }, [reader, scope]);
  useEffect(() => {
    if (!ui) return;
    const sync = () => scope.syncSettings(ui.store.getState().settings);
    sync();
    return ui.store.subscribe(sync);
  }, [ui, scope]);

  return (
    <TTSStoreContext.Provider value={scope}>
      {progress ? null : <LegacyProgressBridge onChange={scope.setLegacyProgress} />}
      <TTSCompatibility scope={scope}>{children}</TTSCompatibility>
    </TTSStoreContext.Provider>
  );
}
