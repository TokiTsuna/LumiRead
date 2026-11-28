import React from 'react';
import { Bookmark, Folder, Highlighter, LibraryBig, ListTree, Search } from 'lucide-react';
import { cn } from '@/components/ui/m3e';
import { handleTabListKeyDown } from '@/utils/tabNavigation';
import type { SidebarTab } from '../../types/reader';

export const SIDEBAR_TABS: ReadonlyArray<{ id: SidebarTab; label: string }> = [
  { id: 'toc', label: '大纲' },
  { id: 'library', label: '书架' },
  { id: 'search', label: '搜索' },
  { id: 'highlights', label: '笔记' },
  { id: 'bookmarks', label: '书签' },
];

const TAB_ICONS = {
  toc: ListTree,
  library: LibraryBig,
  search: Search,
  highlights: Highlighter,
  bookmarks: Bookmark,
  vault: Folder,
} satisfies Record<SidebarTab, typeof ListTree>;

const ELECTRON_SIDEBAR_TABS = [...SIDEBAR_TABS, { id: 'vault', label: '文件' } as const];

export function sidebarTabs(isElectron: boolean): typeof SIDEBAR_TABS {
  return isElectron ? ELECTRON_SIDEBAR_TABS : SIDEBAR_TABS;
}

export interface SidebarTabNavProps {
  activeTab: SidebarTab;
  idPrefix: string;
  onSelectTab: (tab: SidebarTab) => void;
  isElectron?: boolean;
}

export const SidebarTabNav: React.FC<SidebarTabNavProps> = ({
  activeTab,
  idPrefix,
  onSelectTab,
  isElectron = false,
}) => (
  <div
    role="tablist"
    aria-label="阅读器侧栏"
    onKeyDown={handleTabListKeyDown}
    className={cn(
      'grid h-[46px] shrink-0 items-center gap-0.5 border-b border-m3e-outline-variant/45 px-1.5 py-1 max-md:border-transparent',
      isElectron ? 'grid-cols-6' : 'grid-cols-5',
    )}
  >
    {sidebarTabs(isElectron).map(tab => {
      const Icon = TAB_ICONS[tab.id];
      const selected = activeTab === tab.id;
      return (
        <button
          key={tab.id}
          type="button"
          role="tab"
          id={`${idPrefix}-tab-${tab.id}`}
          aria-controls={`${idPrefix}-panel-${tab.id}`}
          aria-selected={selected}
          tabIndex={selected ? 0 : -1}
          onClick={() => onSelectTab(tab.id)}
          className="group flex h-[37px] flex-col items-center justify-center gap-0.5 rounded-m3e-sm cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-m3e-primary"
        >
          <span
            className={cn(
              'flex h-[22px] w-9 items-center justify-center rounded-full transition-[border-radius,background-color,color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast group-active:rounded-m3e-xs motion-safe:group-active:scale-95',
              selected
                ? 'bg-m3e-primary-container text-m3e-on-primary-container'
                : 'text-m3e-on-surface-variant group-hover:bg-m3e-state-hover group-hover:text-m3e-on-surface',
            )}
          >
            <Icon className="size-[15px]" aria-hidden="true" />
          </span>
          <span
            className={cn(
              'text-[10px] leading-[13px] tracking-tight',
              selected
                ? 'font-semibold text-m3e-on-surface'
                : 'font-medium text-m3e-on-surface-variant',
            )}
          >
            {tab.label}
          </span>
        </button>
      );
    })}
  </div>
);
