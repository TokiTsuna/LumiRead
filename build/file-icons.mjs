import { Buffer } from 'node:buffer';
import { pageSpan, paperPage, rosePage, tracePath } from './saga-icon.mjs';

const GRID = 1024;
const SAMPLES = 4;
const PAPER_TOP = 0xfdfbf7;
const PAPER_BOTTOM = 0xf5eee3;
const OUTLINE = 0xc7b8be;
const FOLD = 0xefe5d8;
const PLUM = 0x32212b;
const LABEL = 0xfffdf9;
const EPUB_GREEN = 0x1f6b52;

export const FILE_ICON_SPECS = {
  md: { label: 'MD', accent: 0xe8829c, capsule: 0x9d3354 },
  epub: { label: 'EPUB', accent: 0x4ea885, capsule: EPUB_GREEN },
  txt: { label: 'TXT', accent: 0xa69b90, capsule: 0x57504a },
  // This warm rim behind each letter gives the label 5.64:1 contrast and retains the capsule fill.
  html: { label: 'HTML', accent: 0xe58555, capsule: 0xb84a1e, labelOutline: 0xae451c },
  mhtml: { label: 'MHTML', accent: 0x6f8fd1, capsule: 0x37528a },
};

function polygon(...points) {
  return [...points, points[0]];
}

// Geometric capitals on a 100-unit cap height. Counter contours use even-odd fill.
const GLYPHS = {
  M: [
    92,
    polygon(
      [0, 0],
      [21, 0],
      [46, 45],
      [71, 0],
      [92, 0],
      [92, 100],
      [73, 100],
      [73, 34],
      [51, 74],
      [41, 74],
      [19, 34],
      [19, 100],
      [0, 100],
    ),
  ],
  D: [
    78,
    tracePath(
      [0, 0],
      [
        [31, 0],
        [61, 0, 78, 18, 78, 50],
        [78, 82, 61, 100, 31, 100],
        [0, 100],
      ],
    ),
    tracePath(
      [20, 18],
      [
        [30, 18],
        [48, 18, 58, 29, 58, 50],
        [58, 71, 48, 82, 30, 82],
        [20, 82],
      ],
    ),
  ],
  E: [
    64,
    polygon(
      [0, 0],
      [64, 0],
      [64, 18],
      [20, 18],
      [20, 40],
      [59, 40],
      [59, 58],
      [20, 58],
      [20, 82],
      [64, 82],
      [64, 100],
      [0, 100],
    ),
  ],
  P: [
    71,
    tracePath(
      [0, 0],
      [
        [36, 0],
        [59, 0, 71, 12, 71, 33],
        [71, 54, 59, 66, 36, 66],
        [20, 66],
        [20, 100],
        [0, 100],
      ],
    ),
    tracePath(
      [20, 18],
      [
        [35, 18],
        [46, 18, 51, 23, 51, 33],
        [51, 43, 46, 48, 35, 48],
        [20, 48],
      ],
    ),
  ],
  U: [
    77,
    tracePath(
      [0, 0],
      [
        [20, 0],
        [20, 62],
        [20, 76, 26, 83, 38.5, 83],
        [51, 83, 57, 76, 57, 62],
        [57, 0],
        [77, 0],
        [77, 62],
        [77, 87, 64, 100, 38.5, 100],
        [13, 100, 0, 87, 0, 62],
      ],
    ),
  ],
  B: [
    74,
    tracePath(
      [0, 0],
      [
        [37, 0],
        [57, 0, 69, 10, 69, 26],
        [69, 37, 64, 44, 57, 47],
        [68, 50, 74, 59, 74, 71],
        [74, 90, 61, 100, 39, 100],
        [0, 100],
      ],
    ),
    tracePath(
      [20, 17],
      [
        [35, 17],
        [45, 17, 49, 21, 49, 28],
        [49, 35, 45, 39, 35, 39],
        [20, 39],
      ],
    ),
    tracePath(
      [20, 56],
      [
        [38, 56],
        [48, 56, 54, 61, 54, 70],
        [54, 79, 48, 83, 38, 83],
        [20, 83],
      ],
    ),
  ],
  T: [
    75,
    polygon([0, 0], [75, 0], [75, 18], [47.5, 18], [47.5, 100], [27.5, 100], [27.5, 18], [0, 18]),
  ],
  X: [
    81,
    polygon(
      [1, 0],
      [24, 0],
      [40.5, 32],
      [57, 0],
      [80, 0],
      [52, 49],
      [81, 100],
      [58, 100],
      [40.5, 66],
      [23, 100],
      [0, 100],
      [29, 49],
    ),
  ],
  H: [
    75,
    polygon(
      [0, 0],
      [20, 0],
      [20, 39],
      [55, 39],
      [55, 0],
      [75, 0],
      [75, 100],
      [55, 100],
      [55, 58],
      [20, 58],
      [20, 100],
      [0, 100],
    ),
  ],
  L: [62, polygon([0, 0], [20, 0], [20, 82], [62, 82], [62, 100], [0, 100])],
};

function glyphSpans(contours, y) {
  const edges = [];
  for (const path of contours) {
    for (let i = 1; i < path.length; i++) {
      const [x0, y0] = path[i - 1];
      const [x1, y1] = path[i];
      if (y0 > y !== y1 > y) edges.push(x0 + ((x1 - x0) * (y - y0)) / (y1 - y0));
    }
  }
  edges.sort((a, b) => a - b);
  const spans = [];
  for (let i = 0; i < edges.length; i += 2) spans.push([edges[i], edges[i + 1]]);
  return spans;
}

function roundInset(y, top, bottom, radius) {
  const dy = Math.max(0, top + radius - y, y - bottom + radius);
  return radius - Math.sqrt(Math.max(0, radius ** 2 - dy ** 2));
}

function sheetSpan(sheet, y, inset = 0) {
  const { left, right, top, bottom, radius, fold } = sheet;
  if (y < top + inset || y >= bottom - inset) return null;
  const corner = roundInset(y, top + inset, bottom - inset, Math.max(0, radius - inset));
  const foldEdge = fold - (2 - Math.SQRT2) * inset - (y - top - inset);
  return [left + inset + corner, right - inset - Math.max(corner, foldEdge)];
}

function mixColor(from, to, t) {
  const channel = shift => {
    const a = (from >>> shift) & 255;
    const b = (to >>> shift) & 255;
    return Math.round(a + (b - a) * t) << shift;
  };
  return channel(16) | channel(8) | channel(0);
}

function createLayout(size, hardcover) {
  const pixel = GRID / size;
  const simplified = size <= 24;
  const detailed = size >= 64;
  const snap = value => Math.round(value / pixel) * pixel;
  const left = detailed ? 152 : snap(152);
  const top = detailed ? 64 : snap(64);
  return {
    left,
    right: GRID - left,
    top,
    bottom: GRID - top,
    radius: hardcover ? 74 : 48,
    fold: hardcover ? 0 : detailed ? 204 : snap(simplified ? 240 : 212),
    stroke: detailed ? 12 : pixel,
    spine: hardcover ? (detailed ? 94 : Math.max(2 * pixel, snap(94))) : 0,
    bandTop: GRID - top - pixel * (size === 16 ? 4 : 5),
    simplified,
    detailed,
  };
}

function createFoldLayout(sheet) {
  const { right, fold, top, stroke, simplified } = sheet;
  const x = right - fold;
  const bottom = top + fold;
  const lip = simplified ? 0 : stroke * 1.4;
  const curve = simplified ? 0 : 33;
  const edge = tracePath(
    [x, top],
    [
      [right, bottom],
      [right, bottom + lip],
      [x + curve, bottom + lip],
      [x + curve * 0.38, bottom + lip, x, bottom + lip - curve * 0.38, x, bottom + lip - curve],
    ],
  );
  const surface = tracePath(
    [x + lip, top + lip],
    [
      [right - lip, bottom - lip],
      [x + curve + lip, bottom - lip],
      [
        x + lip + curve * 0.38,
        bottom - lip,
        x + lip,
        bottom - lip - curve * 0.38,
        x + lip,
        bottom - lip - curve,
      ],
    ],
  );
  return { edge, surface };
}

function paintShadow(paint, sheet, y) {
  if (!sheet.detailed || y < sheet.bottom - 40) return;
  // Nested rounded silhouettes form a low-opacity penumbra concentrated below the sheet.
  for (let blur = 36; blur >= 3; blur -= 3) {
    const top = sheet.bottom - 50 - blur;
    const bottom = sheet.bottom + 13 + blur;
    if (y < top || y >= bottom) continue;
    const corner = roundInset(y, top, bottom, 30 + blur);
    paint(
      [sheet.left + 9 - blur + corner, sheet.right - 9 + blur - corner],
      0x5d3948,
      36 - blur + 2,
    );
  }
}

function paintBinding(paint, sheet, outer, y) {
  const { left, top, right, spine, simplified, detailed } = sheet;
  const end = left + spine;
  paint([outer[0], end], EPUB_GREEN);
  if (simplified) return;
  if (detailed) {
    paint([outer[0], Math.max(outer[0], left + 12)], 0x184e40);
    paint([Math.max(outer[0], left + 26), left + 41], 0x337b64);
    paint([end - 17, end], 0x195540);
    paint([end, end + 8], 0xd9d2c4);
  }
  const bookmarkLeft = right - 209;
  const bookmarkWidth = 112;
  const notch = top + 151;
  if (y >= notch + 48) return;
  const bite = Math.max(0, ((y - notch) * bookmarkWidth) / 96);
  const center = bookmarkLeft + bookmarkWidth / 2;
  paint([bookmarkLeft, center - bite], EPUB_GREEN);
  paint([center + bite, bookmarkLeft + bookmarkWidth], EPUB_GREEN);
}

function paintSheet(paint, sheet, fold, y) {
  const outer = sheetSpan(sheet, y);
  if (!outer) return;
  paint(outer, OUTLINE);
  const inner = sheetSpan(sheet, y, sheet.stroke);
  const paper = sheet.detailed
    ? mixColor(PAPER_TOP, PAPER_BOTTOM, (y - sheet.top) / (sheet.bottom - sheet.top))
    : PAPER_TOP;
  paint(inner, paper);
  if (fold && inner) {
    const creaseY = sheet.top + sheet.fold;
    if (sheet.detailed && y >= creaseY - 20 && y < creaseY + 32) {
      const shadow = pageSpan(fold.edge, y - 14);
      if (shadow) {
        const fade = 1 - Math.max(0, y - creaseY) / 32;
        paint([shadow[0], Math.min(shadow[1], inner[1])], mixColor(paper, PLUM, 0.18 * fade));
      }
    }
    const edge = pageSpan(fold.edge, y);
    const surface = pageSpan(fold.surface, y);
    if (edge) paint([edge[0], Math.min(edge[1], inner[1])], sheet.simplified ? FOLD : OUTLINE);
    if (surface && !sheet.simplified) {
      paint([surface[0], Math.min(surface[1], inner[1])], FOLD);
    }
  }
  if (sheet.spine) paintBinding(paint, sheet, outer, y);
}

function createLabel(spec, sheet, pixel) {
  const scale = sheet.detailed ? 1.04 : 1.28;
  const centerY = sheet.detailed ? 810 : 803;
  const gap = 14 * scale;
  const glyphs = [...spec.label].map(letter => GLYPHS[letter]);
  const width =
    glyphs.reduce((total, [advance]) => total + advance * scale, 0) + gap * (glyphs.length - 1);
  const halfWidth = Math.max(sheet.detailed ? 189 : 202, width / 2 + 57);
  let x = GRID / 2 - width / 2;
  return {
    left: GRID / 2 - halfWidth,
    right: GRID / 2 + halfWidth,
    top: centerY - (sheet.detailed ? 90 : 97),
    bottom: centerY + (sheet.detailed ? 90 : 97),
    capTop: sheet.detailed ? centerY - 50 * scale : Math.round((centerY - 64) / pixel) * pixel,
    scale,
    halo: Math.max(8, pixel * 0.65),
    glyphs: glyphs.map(([advance, ...contours]) => {
      const glyph = { x, contours };
      x += advance * scale + gap;
      return glyph;
    }),
  };
}

function paintLabel(paint, label, spec, y) {
  if (y < label.top || y >= label.bottom) return;
  const inset = roundInset(y, label.top, label.bottom, (label.bottom - label.top) / 2);
  paint([label.left + inset, label.right - inset], spec.capsule);
  const drawLetters = (color, dy, spread) => {
    const localY = (y + dy - label.capTop) / label.scale;
    if (localY < 0 || localY >= 100) return;
    for (const { x, contours } of label.glyphs) {
      for (const [left, right] of glyphSpans(contours, localY)) {
        paint([x + left * label.scale - spread, x + right * label.scale + spread], color);
      }
    }
  };
  if (spec.labelOutline) {
    const halo = label.halo;
    drawLetters(spec.labelOutline, -halo, halo * 0.7);
    drawLetters(spec.labelOutline, 0, halo);
    drawLetters(spec.labelOutline, halo, halo * 0.7);
  }
  drawLetters(LABEL, 0, 0);
}

function createScanlineRenderer(type, spec, size) {
  const pixel = GRID / size;
  const sheet = createLayout(size, type === 'epub');
  const fold = sheet.fold ? createFoldLayout(sheet) : null;
  const label = sheet.simplified ? null : createLabel(spec, sheet, pixel);
  const markScale = sheet.detailed ? 0.78 : 0.84;
  const markCenterY = sheet.simplified ? 430 : sheet.detailed ? 459 : 448;
  const mark = page =>
    page.map(([x, y]) => [GRID / 2 + (x - 515) * markScale, markCenterY + (y - 503) * markScale]);
  const leftPage = mark(paperPage);
  const rightPage = mark(rosePage);
  return (paint, y) => {
    paintShadow(paint, sheet, y);
    paintSheet(paint, sheet, fold, y);
    paint(pageSpan(leftPage, y), PLUM);
    paint(pageSpan(rightPage, y), spec.accent);
    if (label) {
      paintLabel(paint, label, spec, y);
    } else if (y >= sheet.bandTop) {
      const band = sheetSpan(sheet, y, sheet.stroke);
      if (band) paint([Math.max(band[0], sheet.left + sheet.spine), band[1]], spec.capsule);
    }
  };
}

// Average opacity separately from RGB so transparent samples cannot darken straight-alpha edges.
function writePixelRow(pixels, offset, scanlines) {
  for (let x = 0; x < scanlines[0].length; x += SAMPLES) {
    let red = 0;
    let green = 0;
    let blue = 0;
    let alpha = 0;
    for (const row of scanlines) {
      for (let subX = 0; subX < SAMPLES; subX++) {
        const color = row[x + subX];
        const opacity = color >>> 24;
        red += ((color >>> 16) & 255) * opacity;
        green += ((color >>> 8) & 255) * opacity;
        blue += (color & 255) * opacity;
        alpha += opacity;
      }
    }
    if (alpha) {
      pixels[offset] = Math.round(red / alpha);
      pixels[offset + 1] = Math.round(green / alpha);
      pixels[offset + 2] = Math.round(blue / alpha);
      pixels[offset + 3] = Math.round(alpha / SAMPLES ** 2);
    }
    offset += 4;
  }
}

/** Render a file association icon as straight-alpha RGBA with 4×4 coverage sampling. */
export function renderFileIcon(type, size) {
  if (!Object.hasOwn(FILE_ICON_SPECS, type)) throw new RangeError(`Unknown file icon: ${type}`);
  if (!Number.isInteger(size) || size <= 0) throw new RangeError(`Invalid file icon size: ${size}`);

  const renderScanline = createScanlineRenderer(type, FILE_ICON_SPECS[type], size);
  const pixels = Buffer.alloc(size * size * 4);
  const sampleWidth = size * SAMPLES;
  const step = GRID / sampleWidth;
  const scanlines = Array.from({ length: SAMPLES }, () => new Uint32Array(sampleWidth));
  for (let row = 0; row < size; row++) {
    for (const [subY, samples] of scanlines.entries()) {
      samples.fill(0);
      renderScanline(
        (span, color, alpha = 255) => {
          if (!span || span[0] >= span[1]) return;
          const start = Math.max(0, Math.ceil(span[0] / step - 0.5));
          const end = Math.min(sampleWidth, Math.ceil(span[1] / step - 0.5));
          samples.fill((alpha << 24) | color, start, end);
        },
        (row * SAMPLES + subY + 0.5) * step,
      );
    }
    writePixelRow(pixels, row * size * 4, scanlines);
  }
  return pixels;
}
