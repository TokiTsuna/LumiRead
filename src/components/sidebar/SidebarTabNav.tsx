import React from 'react';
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
      'grid gap-1 px-2 py-2 border-b border-m3e-outline-variant/45 text-[11px]',
      isElectron ? 'grid-cols-6' : 'grid-cols-5',
    )}
  >
    {sidebarTabs(isElectron).map(tab => (
      <button
        key={tab.id}
        type="button"
        role="tab"
        id={`${idPrefix}-tab-${tab.id}`}
        aria-controls={`${idPrefix}-panel-${tab.id}`}
        aria-selected={activeTab === tab.id}
        tabIndex={activeTab === tab.id ? 0 : -1}
        onClick={() => onSelectTab(tab.id)}
        className={cn(
          'py-1.5 px-1 text-center whitespace-nowrap rounded-full active:rounded-m3e-sm cursor-pointer transition-[border-radius,background-color,color,transform] duration-m3e-spatial-fast ease-m3e-spatial-fast active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-m3e-primary',
          activeTab === tab.id
            ? 'bg-m3e-secondary-container text-m3e-on-secondary-container font-semibold shadow-m3e-1'
            : 'text-m3e-on-surface-variant font-medium hover:text-m3e-on-surface hover:bg-m3e-state-hover',
        )}
      >
        {tab.label}
      </button>
    ))}
  </div>
);
