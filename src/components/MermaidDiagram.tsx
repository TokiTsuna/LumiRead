import React, { useEffect, useMemo, useRef, useState } from 'react';
import { renderMermaidSvgSafe } from '../services/mermaidService';

interface MermaidDiagramProps {
  code: string;
  theme: string;
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = ({ code, theme }) => {
  const [svgContent, setSvgContent] = useState<string>('');
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const [retryCount, setRetryCount] = useState(0);

  const requestIdRef = useRef(0);
  const svgHtmlObject = useMemo(() => ({ __html: svgContent }), [svgContent]);

  useEffect(() => {
    let isMounted = true;
    const requestId = ++requestIdRef.current;
    setStatus('loading');

    renderMermaidSvgSafe(code, theme, {
      // Late settlement (M12): a render that outlives the caller timeout may
      // still succeed; accept it only if this request has not been superseded.
      onLateSettled: lateResult => {
        if (!isMounted || requestId !== requestIdRef.current) return;
        if (lateResult.success && lateResult.svg) {
          setSvgContent(lateResult.svg);
          setStatus('success');
        }
      },
    })
      .then(result => {
        if (!isMounted || requestId !== requestIdRef.current) return;
        if (result.success && result.svg) {
          setSvgContent(result.svg);
          setStatus('success');
        } else {
          setErrorMsg(result.error || '图表语法解析异常');
          setStatus('error');
        }
      })
      .catch(err => {
        if (!isMounted || requestId !== requestIdRef.current) return;
        setErrorMsg(err instanceof Error ? err.message : '图表渲染异常');
        setStatus('error');
      });

    return () => {
      isMounted = false;
      // Invalidate the in-flight request. Assignment (not ++) avoids reading
      // .current inside cleanup, where React lint warns the ref may be stale.
      requestIdRef.current = requestId + 1;
    };
  }, [code, theme, retryCount]);

  if (status === 'loading') {
    return (
      <div className="w-full p-6 flex flex-col items-center justify-center border border-current/10 bg-current/5 animate-pulse rounded-md">
        <span className="font-mono text-xs opacity-50">Rendering Diagram...</span>
      </div>
    );
  }

  if (status === 'error') {
    return (
      <div className="w-full p-4 border border-red-500/30 bg-red-500/5 rounded-md flex flex-col items-center justify-center text-center">
        <span className="text-red-500 font-bold text-xs mb-1">图表渲染异常</span>
        <span className="text-[10px] text-red-500/70 font-mono break-all">{errorMsg}</span>
        <button
          type="button"
          className="lumi-mermaid-retry-btn px-2.5 py-1 mt-2 bg-red-500/10 hover:bg-red-500/20 text-red-600 dark:text-red-400 border border-red-500/30 rounded text-[11px] font-mono cursor-pointer transition-colors"
          title="重新尝试渲染此图表"
          onClick={() => setRetryCount(count => count + 1)}
        >
          重试渲染
        </button>
      </div>
    );
  }

  return (
    <div
      data-lumi-diagram=""
      className="mermaid-svg-container w-full overflow-x-auto flex justify-center p-4 border border-current/10 bg-current/2 rounded-md"
      dangerouslySetInnerHTML={svgHtmlObject}
    />
  );
};
