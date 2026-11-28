import { useEffect, useMemo, useState } from 'react';
import type { ReaderSettings } from '@/types/reader';
import { showToast } from '@/utils/toastBus';

export type ScriptConverter = (text: string) => string;
type Dictionary = typeof import('@/utils/chineseScript');
export const originalText: ScriptConverter = text => text;

export function useScriptConverter(mode: ReaderSettings['scriptConversion']): ScriptConverter {
  const [dictionary, setDictionary] = useState<Dictionary>();
  useEffect(() => {
    if (!mode || mode === 'off' || dictionary) return;
    let active = true;
    void import('@/utils/chineseScript')
      .then(module => {
        if (active) setDictionary(module);
      })
      .catch(() => {
        if (active) showToast('无法加载繁简转换词表');
      });
    return () => {
      active = false;
    };
  }, [mode, dictionary]);
  return useMemo(
    () =>
      dictionary && mode && mode !== 'off'
        ? (text: string) => dictionary.convertScript(text, mode)
        : originalText,
    [mode, dictionary],
  );
}
