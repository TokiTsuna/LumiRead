import mermaid from 'mermaid';

let isInitialized = false;

// Initialize Mermaid once globally
export function initMermaidOnce(): void {
  if (isInitialized) return;
  try {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      suppressErrorRendering: true,
      logLevel: 'error',
      // Base styling, dynamic theming will be handled via pragmas
      fontFamily: 'Inter, system-ui, sans-serif',
      flowchart: { useMaxWidth: true, htmlLabels: true, curve: 'basis' },
      sequence: { useMaxWidth: true },
      gantt: { useMaxWidth: true },
    });
    isInitialized = true;
  } catch (err) {
    console.warn('Mermaid global init warning:', err);
  }
}

// Unescape any HTML entities if needed
function decodeEntities(str: string): string {
  return str
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

/**
 * Safely render a Mermaid diagram string to SVG with timeout protection
 */
export async function renderMermaidSvg(id: string, rawCode: string, theme: string): Promise<string> {
  initMermaidOnce();

  const cleanCode = decodeEntities(rawCode.trim());
  if (!cleanCode) return '';

  // Inject theme dynamically via pragma to avoid initialize() deadlocks
  const isDark = theme === 'dark' || theme === 'forest' || theme === 'amber';
  const themePragma = `%%{init: {"theme": "${isDark ? 'dark' : 'neutral'}", "themeVariables": { "darkMode": ${isDark} }}}%%\n`;
  const finalCode = themePragma + cleanCode;

  const renderPromise = (async () => {
    try {
      const { svg } = await mermaid.render(id, finalCode);
      return svg;
    } catch (e) {
      // Fallback: try rendering cleanCode without pragma in case pragma is rejected by specific chart type
      const { svg } = await mermaid.render(`${id}_fb`, cleanCode);
      return svg;
    }
  })();

  const timeoutPromise = new Promise<string>((_, reject) => {
    setTimeout(() => reject(new Error('Mermaid render timeout (3s)')), 3000);
  });

  try {
    return await Promise.race([renderPromise, timeoutPromise]);
  } finally {
    // Cleanup any stray error/temp divs attached by Mermaid to document.body
    if (typeof document !== 'undefined') {
      const stray = document.querySelectorAll(`div[id^="d${id}"], div[id^="${id}"]`);
      stray.forEach(el => {
        if (el.parentElement === document.body) {
          el.remove();
        }
      });
    }
  }
}
