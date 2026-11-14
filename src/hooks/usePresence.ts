import { useEffect, useState } from 'react';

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
  const [presence, setPresence] = useState({ open: isOpen, mounted: isOpen });
  if (presence.open !== isOpen) {
    setPresence({ open: isOpen, mounted: true });
  }

  useEffect(() => {
    if (isOpen || !presence.mounted) return;
    const timer = setTimeout(() => setPresence({ open: false, mounted: false }), exitMs);
    return () => clearTimeout(timer);
  }, [isOpen, exitMs, presence.mounted]);

  return { shouldRender: isOpen || presence.mounted, isExiting: !isOpen && presence.mounted };
}
