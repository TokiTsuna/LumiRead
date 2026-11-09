import React from 'react';
import type { SidebarTab } from '../../types/reader';

const SIDEBAR_TABS: ReadonlyArray<{ id: SidebarTab; label: string }> = [
  { id: 'toc', label: '大纲' },
  { id: 'library', label: '书架' },
  { id: 'search', label: '搜索' },
  { id: 'highlights', label: '笔记' },
  { id: 'bookmarks', label: '书签' },
];

export interface SidebarTabNavProps {
  activeTab: SidebarTab;
  onSelectTab: (tab: SidebarTab) => void;
}

/** B-34：侧栏顶部 5 个 Tab 的导航（纯展示）。 */
export const SidebarTabNav: React.FC<SidebarTabNavProps> = ({ activeTab, onSelectTab }) => (
  <div className="grid grid-cols-5 border-b border-current/15 font-mono text-[11px]">
    {SIDEBAR_TABS.map(tab => (
      <button
        key={tab.id}
        type="button"
        onClick={() => onSelectTab(tab.id)}
        className={`py-2 text-center border-r last:border-r-0 border-current/15 transition-all cursor-pointer font-medium ${
          activeTab === tab.id
            ? 'bg-current/10 text-current border-b-2 border-b-swiss-red font-bold'
            : 'text-current/60 hover:text-current hover:bg-current/5'
        }`}
      >
        {tab.label}
      </button>
    ))}
  </div>
);
