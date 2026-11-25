import { escapeHtml } from '@/utils/htmlUtils';

export function renderMermaidDisabledHtml(rawCode: string): string {
  return `
    <div class="w-full p-3 bg-black/20 border border-current/10 font-mono text-xs rounded-md text-left opacity-80">
      <div class="text-[10px] opacity-60 mb-1">// Mermaid 图表已禁用（可在设置中开启）</div>
      <pre class="overflow-x-auto text-[11px] p-2 bg-black/30 rounded border border-current/5 text-neutral-300 font-mono">${escapeHtml(rawCode)}</pre>
    </div>
  `;
}

export function renderMermaidLoadingHtml(): string {
  return `
    <div class="lumi-mermaid-loading flex items-center gap-2 opacity-60 font-mono text-xs py-4">
      <span class="inline-block w-2 h-2 bg-swiss-red rounded-full animate-ping"></span>
      <span>RENDERING DIAGRAM...</span>
    </div>
  `;
}

export function renderMermaidSvgWrapperHtml(svg: string): string {
  return `<div data-lumi-diagram="" class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2">${svg}</div>`;
}

export function renderMermaidErrorHtml(errorMsg: string, sourceCode?: string): string {
  const detailsBlock =
    sourceCode !== undefined
      ? `
        <div class="flex items-center gap-2 mt-1">
          <button type="button" class="lumi-mermaid-retry-btn px-2.5 py-1 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30 rounded text-[11px] font-mono cursor-pointer transition-colors" title="重新尝试渲染此图表">
            重试渲染
          </button>
        </div>
        <details class="w-full text-left text-xs opacity-75 mt-2">
          <summary class="cursor-pointer font-mono text-[10px] text-neutral-400 hover:text-neutral-200 uppercase select-none">// 查看图表源码</summary>
          <pre class="mt-2 p-3 bg-black/40 border border-current/10 font-mono text-[10px] overflow-x-auto leading-relaxed text-neutral-300">${escapeHtml(sourceCode)}</pre>
        </details>
      `
      : '';

  return `
    <div class="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center font-sans space-y-2">
      <div class="flex items-center gap-1.5 text-red-500 font-bold text-xs">
        <svg class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
        <span>图表渲染异常</span>
      </div>
      <p class="text-[11px] text-red-500/80 font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
      ${detailsBlock}
    </div>
  `;
}
