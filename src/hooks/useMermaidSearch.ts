import { useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { findMermaidTextMatches, type Box, type Point } from '@/utils/mermaidViewport';

interface SearchBox extends Box {
  id: number;
}

interface MermaidSearch {
  query: string;
  index: number;
  boxes: SearchBox[];
  changeQuery(query: string): void;
  step(direction: number): void;
}

export function useMermaidSearch(
  diagramRef: RefObject<HTMLDivElement | null>,
  markup: string,
  open: boolean,
  centerOn: (point: Point, minScale: number, smooth: boolean) => void,
): MermaidSearch {
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const [boxes, setBoxes] = useState<SearchBox[]>([]);
  const ids = useRef({ labels: new WeakMap<SVGTextContentElement, number>(), lastId: 0 });

  function focusMatch(box: Box | undefined): void {
    if (box) {
      const readableScale = Math.max(0.85, 14 / box.height);
      centerOn({ x: box.x + box.width / 2, y: box.y + box.height / 2 }, readableScale, true);
    }
  }

  const refresh = useEffectEvent(() => {
    const diagram = diagramRef.current;
    const svg = diagram?.querySelector<SVGSVGElement>('[data-mermaid-svg] > svg');
    if (!diagram || !svg) return;
    const bounds = diagram.getBoundingClientRect();
    const scaleX = diagram.offsetWidth && bounds.width ? bounds.width / diagram.offsetWidth : 1;
    const scaleY = diagram.offsetHeight && bounds.height ? bounds.height / diagram.offsetHeight : 1;
    const results = findMermaidTextMatches(svg, query).flatMap(node => {
      const rect = node.getBoundingClientRect();
      if (!rect.width || !rect.height) return [];
      const id = ids.current.labels.get(node) ?? ++ids.current.lastId;
      ids.current.labels.set(node, id);
      return [
        {
          id,
          x: (rect.left - bounds.left) / scaleX,
          y: (rect.top - bounds.top) / scaleY,
          width: rect.width / scaleX,
          height: rect.height / scaleY,
        },
      ];
    });
    const nextIndex = Math.min(index, Math.max(0, results.length - 1));
    setBoxes(results);
    setIndex(nextIndex);
    focusMatch(results[nextIndex]);
  });

  useLayoutEffect(() => {
    if (open) refresh();
  }, [markup, open, query]);

  return {
    query,
    index,
    boxes: open ? boxes : [],
    changeQuery(nextQuery) {
      if (nextQuery !== query) {
        setIndex(0);
        setQuery(nextQuery);
      }
    },
    step(direction) {
      if (!boxes.length) return;
      const next = (index + direction + boxes.length) % boxes.length;
      setIndex(next);
      focusMatch(boxes[next]);
    },
  };
}
