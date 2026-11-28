import type { ReactElement } from 'react';
import { createPortal } from 'react-dom';
import { Check, Moon, Sun } from 'lucide-react';
import {
  cn,
  m3eConnectedSegment,
  M3E_MENU_ITEM_CLASSES,
  M3E_POPOVER_CLASSES,
} from '@/components/ui/m3e';
import { useMenuPopover } from '@/hooks/useMenuPopover';
import { useUIActions, useUISelector } from '@/hooks/useUI';
import { THEME_CONFIGS } from '@/types/reader';

export function ThemeQuickPicker(): ReactElement {
  const theme = useUISelector(state => state.settings.theme);
  const { updateSettings } = useUIActions();
  const currentTheme = THEME_CONFIGS.find(item => item.id === theme);
  const ThemeIcon = theme === 'dark' || theme === 'forest' || theme === 'amber' ? Moon : Sun;
  const {
    open,
    menuId,
    menuRef,
    triggerRef,
    toggleMenu,
    closeAndFocusTrigger,
    handleMenuKeyDown,
    handleTriggerKeyDown,
  } = useMenuPopover();
  const hintId = `${menuId}-hint`;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Switch Theme: ${theme}`}
        title={`外观主题：${currentTheme?.name ?? theme} (快捷键 T)`}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        className={m3eConnectedSegment({
          active: open,
          className: 'relative w-7 md:w-auto md:min-w-7 md:px-[7px] md:enabled:active:px-2.5',
        })}
        onClick={toggleMenu}
        onKeyDown={handleTriggerKeyDown}
      >
        <ThemeIcon aria-hidden="true" className="size-3.5" />
        {currentTheme ? (
          <span
            aria-hidden="true"
            className={cn(
              'absolute bottom-1 right-1 size-1.5 rounded-full border border-m3e-outline-variant/70',
              currentTheme.bg,
            )}
          />
        ) : null}
      </button>
      {open && typeof document !== 'undefined'
        ? createPortal(
            <div
              ref={menuRef}
              id={menuId}
              role="menu"
              aria-label="选择阅读主题"
              aria-describedby={hintId}
              data-print-hide
              tabIndex={-1}
              className={cn(M3E_POPOVER_CLASSES, 'w-52')}
              onKeyDown={handleMenuKeyDown}
            >
              {THEME_CONFIGS.map(item => {
                const selected = item.id === theme;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={selected}
                    tabIndex={-1}
                    className={cn(
                      M3E_MENU_ITEM_CLASSES,
                      selected
                        ? 'bg-m3e-primary-container text-m3e-on-primary-container'
                        : 'hover:bg-m3e-state-hover',
                    )}
                    onClick={() => {
                      closeAndFocusTrigger();
                      updateSettings({ theme: item.id });
                    }}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'grid size-6 shrink-0 place-items-center rounded-full border',
                        item.bg,
                        item.border,
                        item.text,
                      )}
                    >
                      <span className="size-2.5 rounded-full bg-current" />
                    </span>
                    <span className="min-w-0 flex-1 break-words">
                      <span className="block font-semibold">{item.name}</span>
                      <span
                        className={cn(
                          'block text-[10px]',
                          selected ? undefined : 'text-m3e-on-surface-variant',
                        )}
                      >
                        {item.desc}
                      </span>
                    </span>
                    {selected ? <Check aria-hidden="true" className="size-3.5 shrink-0" /> : null}
                  </button>
                );
              })}
              <p
                id={hintId}
                className="mt-1 border-t border-m3e-outline-variant/50 px-2.5 py-1.5 text-[10px] text-m3e-on-surface-variant"
              >
                快捷键 T 可依次循环切换
              </p>
            </div>,
            document.body,
          )
        : null}
    </>
  );
}
