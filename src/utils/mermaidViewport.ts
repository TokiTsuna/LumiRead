export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Box extends Point, Size {}

export function centerMermaidViewportOn(point: Point, diagram: Size, scale: number): Point {
  return {
    x: (diagram.width / 2 - point.x) * scale,
    y: (diagram.height / 2 - point.y) * scale,
  };
}

export function getMermaidViewportFrame(
  diagram: Size,
  canvas: Size,
  scale: number,
  position: Point,
): Box {
  return {
    x: diagram.width / 2 - (canvas.width / 2 + position.x) / scale,
    y: diagram.height / 2 - (canvas.height / 2 + position.y) / scale,
    width: canvas.width / scale,
    height: canvas.height / scale,
  };
}

export function getMermaidMinimapPoint(diagram: Size, map: Size, pointer: Point): Point {
  const scale = Math.min(map.width / diagram.width, map.height / diagram.height);
  return {
    x: (pointer.x - (map.width - diagram.width * scale) / 2) / scale,
    y: (pointer.y - (map.height - diagram.height * scale) / 2) / scale,
  };
}

function searchable(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
}

export function findMermaidTextMatches(svg: SVGSVGElement, query: string): SVGTextContentElement[] {
  const needle = searchable(query);
  if (!needle) return [];
  const matches: SVGTextContentElement[] = [];
  for (const text of svg.querySelectorAll('text')) {
    if (
      text.closest(
        'defs, marker, symbol, pattern, clipPath, mask, [hidden], [display="none"], [visibility="hidden"]',
      )
    )
      continue;
    const spans = Array.from(text.querySelectorAll('tspan')).filter(span =>
      searchable(span.textContent ?? '').includes(needle),
    );
    const parents = new Set<Element | null>(spans.map(span => span.parentElement));
    const innermost = spans.filter(span => !parents.has(span));
    if (innermost.length) {
      matches.push(...innermost);
    } else if (
      searchable(text.textContent ?? '').includes(needle) ||
      searchable(Array.from(text.childNodes, node => node.textContent).join(' ')).includes(needle)
    ) {
      matches.push(text);
    }
  }
  return matches;
}
