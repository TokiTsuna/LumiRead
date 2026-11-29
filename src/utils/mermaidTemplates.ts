import { escapeHtml } from '@/utils/htmlUtils';

const FRONTMATTER = /^---[ \t]*\r?\n(?:[^\n]*\n)*?[ \t]*---[ \t]*(?:\r?\n|$)/;

const DIAGRAM_TYPES = new Map([
  ['flowchart', 'FLOWCHART'],
  ['graph', 'FLOWCHART'],
  ['sequencediagram', 'SEQUENCE'],
  ['classdiagram', 'CLASS DIAGRAM'],
  ['statediagram', 'STATE DIAGRAM'],
  ['erdiagram', 'ER DIAGRAM'],
  ['gantt', 'GANTT'],
  ['pie', 'PIE'],
  ['mindmap', 'MIND MAP'],
  ['timeline', 'TIMELINE'],
  ['gitgraph', 'GIT GRAPH'],
  ['journey', 'USER JOURNEY'],
  ['requirementdiagram', 'REQUIREMENT DIAGRAM'],
  ['quadrantchart', 'QUADRANT CHART'],
  ['xychart', 'XY CHART'],
  ['sankey', 'SANKEY'],
  ['architecture', 'ARCHITECTURE'],
  ['block', 'BLOCK DIAGRAM'],
  ['packet', 'PACKET DIAGRAM'],
  ['kanban', 'KANBAN'],
]);

export function detectMermaidDiagramType(code: string): string {
  let start = code.trimStart().replace(FRONTMATTER, '').trimStart();
  while (start.startsWith('%%')) {
    const isDirective = start.startsWith('%%{');
    const end = isDirective ? start.indexOf('}%%', 3) : start.indexOf('\n');
    if (end < 0) return 'MERMAID';
    start = start.slice(end + (isDirective ? 3 : 1)).trimStart();
  }
  const declaration = /^[a-z][\w-]*(?=\s|[:;]|$)/i.exec(start)?.[0];
  const keyword = declaration?.toLowerCase().replace(/-(?:v2|beta)$/, '') ?? '';
  return DIAGRAM_TYPES.get(keyword) ?? 'MERMAID';
}

export function renderMermaidDisabledHtml(rawCode: string): string {
  return `
    <div class="w-full p-3.5 bg-m3e-container-default border border-m3e-outline-variant/55 font-mono text-xs rounded-m3e-md text-left text-m3e-on-surface">
      <div class="text-[10px] text-m3e-on-surface-variant mb-1.5">// Mermaid 图表已禁用（可在设置中开启）</div>
      <pre class="lumi-mermaid-source text-[11px] p-2.5 bg-m3e-container-highest rounded-m3e-sm border border-m3e-outline-variant/45 text-m3e-on-surface">${escapeHtml(rawCode)}</pre>
    </div>
  `;
}

export function renderMermaidLoadingHtml(): string {
  return `
    <div data-lumi-decoration="true" class="lumi-mermaid-loading flex items-center gap-2 text-m3e-on-surface-variant font-mono text-xs py-4">
      <span aria-hidden="true" class="inline-block size-2 bg-m3e-primary rounded-full animate-ping"></span>
      <span>RENDERING DIAGRAM...</span>
    </div>
  `;
}

export function renderMermaidSvgWrapperHtml(svg: string, expanded = false): string {
  return `<div class="w-full min-w-0" data-lumi-decoration="true">
    <div class="lumi-mermaid-preview">
      <div data-lumi-diagram="" class="mermaid-svg-container w-full overflow-x-auto flex justify-center py-2 cursor-zoom-in">${svg}</div>
    </div>
    <button type="button" class="lumi-mermaid-tool-btn lumi-mermaid-expand-btn" aria-expanded="${expanded}">${expanded ? '收起图表' : '展开完整图表'}</button>
  </div>`;
}

function getMermaidErrorLine(error: string, source: string): number | undefined {
  const match = /\bline\s+(\d+)\b/i.exec(error);
  if (!match) return;
  const line = Number(match[1]);
  if (!Number.isSafeInteger(line) || line < 1) return;
  if (!/\b(?:parse|lexical) error on line\b/i.test(error)) return line;

  // Mermaid reports parser-relative lines after stripping frontmatter, directives and comments.
  const frontmatter = FRONTMATTER.exec(source)?.[0] ?? '';
  const body = source.slice(frontmatter.length);
  let sourceLine = frontmatter.split('\n').length;
  let parserLine = 1;
  let hasCode = false;
  for (const token of body.matchAll(/%%\{[\s\S]*?\}%%|^\s*%%(?!\{)[^\n]+\n?|\n|[^%\s]+|%/gm)) {
    const text = token[0];
    if (text === '\n') {
      if (hasCode && parserLine === line) return sourceLine;
      sourceLine++;
      if (hasCode) parserLine++;
    } else if (text.trimStart().startsWith('%%') && text.length > 1) {
      sourceLine += text.split('\n').length - 1;
    } else {
      hasCode = true;
      if (parserLine === line) return sourceLine;
    }
  }
  return hasCode && parserLine === line ? sourceLine : undefined;
}

export function formatMermaidDiagnostic(code: string, error: string): string {
  return `${code}\n\nMermaid 错误\n${error}`;
}

export function renderMermaidErrorHtml(errorMsg: string, rawCode = ''): string {
  const code = rawCode.replace(/\r\n?/g, '\n');
  const lines = code.split('\n');
  const reportedLine = getMermaidErrorLine(errorMsg, code);
  const errorLine = reportedLine && reportedLine <= lines.length ? reportedLine : undefined;
  const errorDetails =
    code === ''
      ? ''
      : `
    <details class="lumi-mermaid-error-details w-full text-left">
      <summary class="cursor-pointer font-semibold text-xs select-none">查看源码${errorLine ? ` · 第 ${errorLine} 行` : ''}</summary>
      <pre class="lumi-mermaid-source lumi-mermaid-error-source"><code>${lines
        .map((line, index) => {
          const number = index + 1;
          return `<span class="lumi-mermaid-error-row"${number === errorLine ? ' data-mermaid-error-line' : ''}><span data-mermaid-line-number aria-hidden="true">${number}</span><span>${escapeHtml(line)}</span></span>`;
        })
        .join('')}</code></pre>
    </details>`;
  return `
    <div data-lumi-decoration="true" class="w-full p-4 border border-m3e-outline-variant/60 bg-m3e-error-container text-m3e-on-error-container rounded-m3e-md flex flex-col items-center justify-center text-center font-sans space-y-2">
      <div class="flex items-center gap-1.5 font-bold text-xs">
        <svg aria-hidden="true" class="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor"><path stroke-linecap="round" stroke-linejoin="round" stroke-width="2" d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" /></svg>
        <span>图表渲染异常</span>
      </div>
      <p data-mermaid-error-message class="text-left text-[11px] font-mono whitespace-pre-wrap break-words max-w-full">${escapeHtml(errorMsg)}</p>
      <div class="flex flex-wrap items-center justify-center gap-2">
        <button type="button" class="lumi-mermaid-tool-btn lumi-mermaid-retry-btn" title="重新尝试渲染此图表">重试渲染</button>
        <button type="button" class="lumi-mermaid-tool-btn lumi-mermaid-copy-error-btn">复制源码与报错</button>
      </div>
      ${errorDetails}
    </div>
  `;
}
