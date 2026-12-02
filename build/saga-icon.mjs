const DESIGN_SIZE = 1024;
const CORNER_CENTER = 280;
const SAMPLES = 4;
const BORDER = [93, 57, 72];
const TILE = [50, 33, 43];
const PAPER = [255, 240, 220];
const ROSE = [244, 161, 179];

export function tracePath(start, segments) {
  const points = [start];
  for (const segment of segments) {
    if (segment.length === 2) {
      points.push(segment);
      continue;
    }
    const [x0, y0] = points.at(-1);
    const [x1, y1, x2, y2, x3, y3] = segment;
    for (let step = 1; step <= 32; step++) {
      const t = step / 32;
      const u = 1 - t;
      points.push([
        u ** 3 * x0 + 3 * u ** 2 * t * x1 + 3 * u * t ** 2 * x2 + t ** 3 * x3,
        u ** 3 * y0 + 3 * u ** 2 * t * y1 + 3 * u * t ** 2 * y2 + t ** 3 * y3,
      ]);
    }
  }
  points.push(start);
  return points;
}

// Share the approved SVG geometry with the raster icon generators.
export const SAGA_PAGE_PATH =
  'M219 626 374 326C406 264 461 233 531 233H559C599 233 623 275 604 310L432 635C410 677 364 704 317 704H265C226 704 201 661 219 626Z';
export const SAGA_PAGE_OFFSET = [209, 69];

function traceSagaPage() {
  const [[, , move], ...commands] = SAGA_PAGE_PATH.matchAll(/([MCLH])([\d ]+)/g);
  const [startX, startY, lineX, lineY] = move.split(' ').map(Number);
  let pageY = lineY;
  return tracePath([startX, startY], [
    [lineX, lineY],
    ...commands.map(([, command, coordinates]) => {
      const points = coordinates.split(' ').map(Number);
      if (command === 'H') return [points[0], pageY];
      pageY = points.at(-1);
      return points;
    }),
  ]);
}

export const paperPage = /* @__PURE__ */ traceSagaPage();
export const rosePage = /* @__PURE__ */ paperPage.map(([x, y]) => [
  x + SAGA_PAGE_OFFSET[0],
  y + SAGA_PAGE_OFFSET[1],
]);

function tileSpan(y, inset) {
  if (y < inset || y >= DESIGN_SIZE - inset) return null;
  const radius = CORNER_CENTER - inset;
  const dy = Math.max(0, CORNER_CENTER - y, y - (DESIGN_SIZE - CORNER_CENTER));
  const left = CORNER_CENTER - Math.sqrt(radius ** 2 - dy ** 2);
  return [left, DESIGN_SIZE - left];
}

// Each page crosses a horizontal scanline in a single interval.
export function pageSpan(path, y) {
  let left = Infinity;
  let right = -Infinity;
  for (let i = 1; i < path.length; i++) {
    const [x0, y0] = path[i - 1];
    const [x1, y1] = path[i];
    if ((y0 > y) === (y1 > y)) continue;
    const x = x0 + ((x1 - x0) * (y - y0)) / (y1 - y0);
    left = Math.min(left, x);
    right = Math.max(right, x);
  }
  return left < right ? [left, right] : null;
}

function isInSpan(span, x) {
  return span !== null && x >= span[0] && x < span[1];
}

function sampleColor(x, { outer, inner, paper, rose }) {
  if (isInSpan(rose, x)) return ROSE;
  if (isInSpan(paper, x)) return PAPER;
  if (isInSpan(inner, x)) return TILE;
  if (isInSpan(outer, x)) return BORDER;
  return null;
}

/** Render the shared icon as straight-alpha RGBA for PNG, ICO and installer artwork. */
export function renderSagaIcon(size) {
  const pixels = Buffer.alloc(size * size * 4);
  const step = DESIGN_SIZE / (size * SAMPLES);
  for (let y = 0; y < size; y++) {
    const scanlines = Array.from({ length: SAMPLES }, (_, sample) => {
      const sampleY = (y * SAMPLES + sample + 0.5) * step;
      return {
        outer: tileSpan(sampleY, 52),
        inner: tileSpan(sampleY, 59),
        paper: pageSpan(paperPage, sampleY),
        rose: pageSpan(rosePage, sampleY),
      };
    });
    for (let x = 0; x < size; x++) {
      let count = 0;
      let red = 0;
      let green = 0;
      let blue = 0;
      for (const scanline of scanlines) {
        for (let sample = 0; sample < SAMPLES; sample++) {
          const color = sampleColor((x * SAMPLES + sample + 0.5) * step, scanline);
          if (!color) continue;
          red += color[0];
          green += color[1];
          blue += color[2];
          count++;
        }
      }
      if (!count) continue;
      const offset = (y * size + x) * 4;
      pixels[offset] = Math.round(red / count);
      pixels[offset + 1] = Math.round(green / count);
      pixels[offset + 2] = Math.round(blue / count);
      pixels[offset + 3] = Math.round((count * 255) / SAMPLES ** 2);
    }
  }
  return pixels;
}
