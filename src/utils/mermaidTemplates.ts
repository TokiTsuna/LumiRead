import { escapeHtml } from '@/utils/htmlUtils';

export function renderMermaidDisabledHtml(rawCode: string): string {
  return `
    <div class="w-full p-3.5 bg-m3e-container-default border border-m3e-outline-variant/55 font-mono text-xs rounded-m3e-md text-left text-m3e-on-surface">
      <div class="text-[10px] text-m3e-on-surface-variant mb-1.5">// Mermaid 图表已禁用（可在设置中开启）</div>
      <pre class="overflow-x-auto text-[11px] p-2.5 bg-m3e-container-highest rounded-m3e-sm border border-m3e-outline-variant/45 text-m3e-on-surface font-mono">${escapeHtml(rawCode)}</pre>
    </div>
  `;
}

export function renderMermaidLoadingHtml(): string {
  return `
    <div class="lumi-mermaid-loading flex items-center gap-2 text-m3e-on-surface-variant font-mono text-xs py-4">
      <span aria-hidden="true" class="inline-block size-2 bg-m3e-primary rounded-full animate-ping"></span>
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
          <button type="button" class="lumi-mermaid-retry-btn px-3 py-1 bg-m3e-container-low hover:bg-m3e-state-hover text-m3e-on-surface border border-m3e-outline-variant rounded-full text-[11px] font-mono font-semibold cursor-pointer transition-colors" title="重新尝试渲染此图表">
            重试渲染
          </button>
        </div>
        <details class="w-full text-left text-xs mt-2">
          <summary class="cursor-pointer font-mono text-[10px] text-m3e-on-error-container uppercase select-none">// 查看图表源码</summary>
          <pre class="mt-2 p-3 bg-m3e-container-highest border border-m3e-outline-variant/50 rounded-m3e-sm font-mono text-[10px] overflow-x-auto leading-relaxed text-m3e-on-surface">${escapeHtml(sourceCode)}</pre>
        </details>
      `
      : '';

  return `
    <div class="w-full p-4 border border-m3e-outline-variant/60 bg-m3e-error-container text-m3e-on-error-container rounded-m3e-md flex flex-col items-center justify-center text-center font-sans space-y-2">
      <div class="flex items-center gap-1.5 font-bold text-xs">
        <svg aria-hidden="true" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
        <span>图表渲染异常</span>
      </div>
      <p class="text-[11px] font-mono break-all max-w-xl">${escapeHtml(errorMsg)}</p>
      ${detailsBlock}
    </div>
  `;
}
