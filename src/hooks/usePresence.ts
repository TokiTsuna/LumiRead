import { useEffect, useRef, useState } from 'react';

/**
 * 退出过渡期保持挂载：`isOpen` 翻为 false 后，仍渲染 `exitMs` 毫秒并暴露
 * `isExiting`，供元素播放退出动画，到期后再真正卸载。用于弹窗/抽屉/Toast
 * 的对称进出（进入淡入、退出淡出），避免 `return null` 的瞬间消失。
 */
export function usePresence(
  isOpen: boolean,
  exitMs = 120,
): {
  shouldRender: boolean;
  isExiting: boolean;
} {
  const [shouldRender, setShouldRender] = useState(isOpen);
  const [isExiting, setIsExiting] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (isOpen) {
      setShouldRender(true);
      setIsExiting(false);
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
      return;
    }

    setIsExiting(true);
    timerRef.current = setTimeout(() => {
      setShouldRender(false);
      setIsExiting(false);
      timerRef.current = null;
    }, exitMs);
    return () => {
      if (timerRef.current !== null) {
        clearTimeout(timerRef.current);
      }
    };
  }, [isOpen, exitMs]);

  return { shouldRender, isExiting };
}
