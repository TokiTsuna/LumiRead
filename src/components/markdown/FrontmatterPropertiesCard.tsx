import React, { useId, useState } from 'react';

interface FrontmatterPropertiesCardProps {
  frontmatter: Record<string, unknown>;
}

/**
 * C-23：frontmatter 值统一格式化。yaml.parse 可能返回嵌套对象/对象数组/null，
 * 旧代码统一 String(value) 会渲染成 `[object Object]` 或字符串 `null`。
 */
export function formatFrontmatterValue(value: unknown): string {
  if (value === null || value === undefined) return '—';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (Array.isArray(value) || typeof value === 'object') {
    try {
      return JSON.stringify(value) ?? String(value);
    } catch {
      return String(value);
    }
  }
  return String(value);
}

/**
 * Stable duplicate-safe React keys for frontmatter array values (L5: array
 * index keys violate the no-index-key rule and break reconciliation when
 * entries are removed/reordered; repeated values get a -N suffix).
 */
function makeArrayKeys(prefix: string, values: unknown[]): string[] {
  const seen = new Map<string, number>();
  return values.map(value => {
    const base = String(value);
    const occurrence = (seen.get(base) ?? 0) + 1;
    seen.set(base, occurrence);
    return occurrence === 1 ? `${prefix}-${base}` : `${prefix}-${base}-${occurrence}`;
  });
}

/**
 * Obsidian-Style Frontmatter Properties Card View
 */
const FrontmatterPropertiesCard: React.FC<FrontmatterPropertiesCardProps> = ({ frontmatter }) => {
  const [isOpen, setIsOpen] = useState(true);
  const bodyId = useId();
  const keys = Object.keys(frontmatter);

  if (keys.length === 0) return null;

  return (
    <div className="obsidian-properties-card mb-8 border border-m3e-outline-variant/65 bg-m3e-container-low text-m3e-on-surface rounded-m3e-lg overflow-hidden font-sans transition-colors text-xs shadow-m3e-1">
      <button
        type="button"
        aria-expanded={isOpen}
        aria-controls={bodyId}
        onClick={() => setIsOpen(prev => !prev)}
        className="w-full flex items-center justify-between px-4 py-2.5 bg-m3e-container-default/80 hover:bg-m3e-state-hover transition-colors cursor-pointer select-none text-m3e-on-surface"
      >
        <div className="flex items-center gap-2 font-bold tracking-wider uppercase text-[11px]">
          <svg
            aria-hidden="true"
            className="w-3.5 h-3.5 text-m3e-primary"
            fill="none"
            viewBox="0 0 24 24"
            stroke="currentColor"
          >
            <path
              strokeLinecap="round"
              strokeLinejoin="round"
              strokeWidth={2}
              d="M7 7h.01M7 3h5c.512 0 1.024.195 1.414.586l7 7a2 2 0 010 2.828l-7 7a2 2 0 01-2.828 0l-7-7A1.994 1.994 0 013 12V7a4 4 0 014-4z"
            />
          </svg>
          <span>PROPERTIES / 文档属性</span>
          <span className="text-[10px] px-2 py-0.5 rounded-full bg-m3e-secondary-container text-m3e-on-secondary-container font-mono font-semibold">
            {keys.length}
          </span>
        </div>
        <svg
          aria-hidden="true"
          className={`w-4 h-4 transform transition-transform duration-200 text-m3e-on-surface-variant ${isOpen ? 'rotate-180' : ''}`}
          fill="none"
          viewBox="0 0 24 24"
          stroke="currentColor"
        >
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
        </svg>
      </button>

      <div id={bodyId} className={`frontmatter-body ${isOpen ? 'frontmatter-body--open' : ''}`}>
        <div className="frontmatter-body__inner p-4 divide-y divide-m3e-outline-variant/45 space-y-2">
          {keys.map(key => {
            const val = frontmatter[key];
            const isTag = key.toLowerCase() === 'tags' || key.toLowerCase() === 'tag';

            return (
              <div key={key} className="flex items-start justify-between gap-4 pt-2 first:pt-0">
                <span className="font-mono text-[11px] uppercase tracking-wider text-m3e-on-surface-variant min-w-[90px] select-none pt-0.5">
                  {key}
                </span>
                <div className="flex-1 text-right flex flex-wrap justify-end gap-1.5">
                  {isTag && Array.isArray(val) ? (
                    makeArrayKeys(`tag-${key}`, val).map((itemKey, idx) => {
                      const t = val[idx];
                      return (
                        <span
                          key={itemKey}
                          className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full bg-m3e-primary-container text-m3e-on-primary-container font-medium text-[11px] select-all"
                        >
                          <span aria-hidden="true" className="opacity-80">
                            #
                          </span>
                          {formatFrontmatterValue(t)}
                        </span>
                      );
                    })
                  ) : Array.isArray(val) ? (
                    makeArrayKeys(`arr-${key}`, val).map((itemKey, idx) => {
                      const item = val[idx];
                      return (
                        <span
                          key={itemKey}
                          className="inline-block px-2 py-0.5 rounded-m3e-xs bg-m3e-container-high text-m3e-on-surface text-[11px] font-mono"
                        >
                          {formatFrontmatterValue(item)}
                        </span>
                      );
                    })
                  ) : typeof val === 'boolean' ? (
                    <span
                      className={`px-2 py-0.5 rounded-full text-[11px] font-bold ${
                        val
                          ? 'bg-m3e-tertiary-container text-m3e-on-tertiary-container'
                          : 'bg-m3e-error-container text-m3e-on-error-container'
                      }`}
                    >
                      {val ? 'TRUE' : 'FALSE'}
                    </span>
                  ) : (
                    <span className="font-medium text-m3e-on-surface break-all select-all">
                      {formatFrontmatterValue(val)}
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};

export { FrontmatterPropertiesCard };
