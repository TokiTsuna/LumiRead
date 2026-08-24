import React, { useEffect, useRef, useState } from 'react';
import { renderMermaidSvgSafe } from '../services/mermaidService';

interface MermaidDiagramProps {
  code: string;
  theme: string;
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = ({ code, theme }) => {
  const [svgContent, setSvgContent] = useState<string>('');
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');

  const requestIdRef = useRef(0);

  useEffect(() => {
    let isMounted = true;
    const requestId = ++requestIdRef.current;
    setStatus('loading');

    renderMermaidSvgSafe(code, theme)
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
      requestIdRef.current++;
    };
  }, [code, theme]);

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
      </div>
    );
  }

  return (
    <div
      className="mermaid-svg-container w-full overflow-x-auto flex justify-center p-4 border border-current/10 bg-current/2 rounded-md"
      dangerouslySetInnerHTML={{ __html: svgContent }}
    />
  );
};
