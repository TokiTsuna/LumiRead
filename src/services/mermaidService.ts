import mermaid from 'mermaid';

let isInitialized = false;

// Initialize Mermaid once globally
export function initMermaidOnce(isDark = false): void {
  try {
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      suppressErrorRendering: true,
      logLevel: 'error',
      theme: isDark ? 'dark' : 'neutral',
      themeVariables: {
        fontFamily: 'Inter, system-ui, sans-serif',
        fontSize: '12px',
        darkMode: isDark,
        primaryColor: isDark ? '#27272a' : '#f4f4f5',
        primaryTextColor: isDark ? '#fafafa' : '#09090b',
        primaryBorderColor: isDark ? '#52525b' : '#d4d4d8',
        lineColor: isDark ? '#a1a1aa' : '#52525b',
        textColor: isDark ? '#fafafa' : '#09090b',
      },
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
export async function renderMermaidSvg(id: string, rawCode: string, isDark = false): Promise<string> {
  if (!isInitialized) {
    initMermaidOnce(isDark);
  }

  const cleanCode = decodeEntities(rawCode.trim());
  if (!cleanCode) return '';

  const renderPromise = (async () => {
    const { svg } = await mermaid.render(id, cleanCode);
    return svg;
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
