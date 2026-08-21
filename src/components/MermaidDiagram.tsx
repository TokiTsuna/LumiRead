import React, { useEffect, useState, useId, useRef } from 'react';
import { renderMermaidSvg } from '../services/mermaidService';

interface MermaidDiagramProps {
  code: string;
  theme: string;
}

export const MermaidDiagram: React.FC<MermaidDiagramProps> = ({ code, theme }) => {
  const [svgContent, setSvgContent] = useState<string>('');
  const [status, setStatus] = useState<'loading' | 'success' | 'error'>('loading');
  const [errorMsg, setErrorMsg] = useState<string>('');
  const uniqueId = useId().replace(/[^a-zA-Z0-9]/g, '_');
  const chartIdRef = useRef<string>(`lumi_diag_${uniqueId}_${Math.random().toString(36).slice(2, 7)}`);

  useEffect(() => {
    let isMounted = true;
    setStatus('loading');

    const render = async () => {
      try {
        const svg = await renderMermaidSvg(chartIdRef.current, code, theme);
        if (isMounted) {
          setSvgContent(svg);
          setStatus('success');
        }
      } catch (err: any) {
        console.warn('Mermaid render failed:', err);
        if (isMounted) {
          setErrorMsg(err.message || 'Render Error');
          setStatus('error');
        }
      }
    };

    render();

    return () => {
      isMounted = false;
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
