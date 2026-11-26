import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const buildDir = __dirname;

const packageJson = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
);

export const SIDEBAR_SIZE = { width: 328, height: 628 };
export const HEADER_SIZE = { width: 300, height: 114 };

export const PAPER_PALETTE = {
  bg: [253, 251, 247], // #fdfbf7 (--m3e-surface)
  bgWarmTop: [251, 247, 239], // #fbf7ef
  bgWarmBottom: [243, 237, 225], // #f3ede1
  stoneTop: [247, 243, 235], // #f7f3eb
  stoneBottom: [237, 231, 219], // #ede7db
  cardLow: [247, 244, 238], // #f7f4ee (--m3e-surface-container-low)
  cardLowest: [255, 255, 255], // #ffffff (--m3e-surface-container-lowest)
  containerHigh: [235, 230, 220], // #ebe6dc (--m3e-surface-container-high)
  primary: [190, 18, 60], // #be123c (--m3e-primary)
  primaryContainer: [255, 228, 232], // #ffe4e8 (--m3e-primary-container)
  onPrimaryContainer: [111, 11, 37], // #6f0b25 (--m3e-on-primary-container)
  secondaryContainer: [235, 227, 213], // #ebe3d5 (--m3e-secondary-container)
  tertiaryContainer: [254, 240, 210], // #fef0d2 (--m3e-tertiary-container)
  amberAccent: [154, 68, 8], // #9a4408
  ink: [28, 25, 23], // #1c1917 (--m3e-on-surface)
  inkMuted: [87, 83, 78], // #57534e (--m3e-on-surface-variant)
  outline: [120, 113, 108], // #78716c (--m3e-outline)
  outlineVariant: [214, 208, 198], // #d6d0c6 (--m3e-outline-variant)
  sageBg: [220, 252, 231], // #dcfce7
  sageText: [22, 101, 52], // #166534
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function sdRoundedBox(px, py, cx, cy, halfW, halfH, radius) {
  const qx = Math.abs(px - cx) - (halfW - radius);
  const qy = Math.abs(py - cy) - (halfH - radius);
  const outDist = Math.hypot(Math.max(qx, 0), Math.max(qy, 0));
  const inDist = Math.min(Math.max(qx, qy), 0);
  return outDist + inDist - radius;
}

function distToSegment(px, py, ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - ax, py - ay);
  const t = clamp(((px - ax) * dx + (py - ay) * dy) / lenSq, 0, 1);
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distToArc(px, py, cx, cy, radius, startAngle, endAngle) {
  const twoPi = Math.PI * 2;
  const sweep = endAngle - startAngle;
  const angle = Math.atan2(py - cy, px - cx);
  const delta = (((angle - startAngle) % twoPi) + twoPi) % twoPi;
  if (delta <= sweep + 1e-6 || twoPi - delta < 1e-4) {
    return Math.abs(Math.hypot(px - cx, py - cy) - radius);
  }
  const sx = cx + radius * Math.cos(startAngle);
  const sy = cy + radius * Math.sin(startAngle);
  const ex = cx + radius * Math.cos(endAngle);
  const ey = cy + radius * Math.sin(endAngle);
  return Math.min(Math.hypot(px - sx, py - sy), Math.hypot(px - ex, py - ey));
}

/**
 * Proportional geometric sans-serif stroke definitions in normalized [0..advance] x [0..1].
 * Rendered via anti-aliased capsule SDF rather than bitmap pixel blocks.
 */
const GLYPHS = {
  A: {
    w: 0.72,
    seg: [
      [0.05, 1, 0.36, 0.02],
      [0.36, 0.02, 0.67, 1],
      [0.16, 0.67, 0.56, 0.67],
    ],
  },
  B: {
    w: 0.68,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 0, 0.38, 0],
      [0.06, 0.48, 0.4, 0.48],
      [0.06, 1, 0.4, 1],
    ],
    arc: [
      [0.38, 0.24, 0.24, -Math.PI / 2, Math.PI / 2],
      [0.4, 0.74, 0.26, -Math.PI / 2, Math.PI / 2],
    ],
  },
  C: {
    w: 0.68,
    seg: [[0.04, 0.34, 0.04, 0.66]],
    arc: [
      [0.38, 0.34, 0.34, -Math.PI, -0.18 * Math.PI],
      [0.38, 0.66, 0.34, 0.18 * Math.PI, Math.PI],
    ],
  },
  D: {
    w: 0.7,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 0, 0.34, 0],
      [0.68, 0.34, 0.68, 0.66],
      [0.06, 1, 0.34, 1],
    ],
    arc: [
      [0.34, 0.34, 0.34, -Math.PI / 2, 0],
      [0.34, 0.66, 0.34, 0, Math.PI / 2],
    ],
  },
  E: {
    w: 0.6,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 0, 0.56, 0],
      [0.06, 0.49, 0.48, 0.49],
      [0.06, 1, 0.56, 1],
    ],
  },
  F: {
    w: 0.56,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 0, 0.54, 0],
      [0.06, 0.5, 0.44, 0.5],
    ],
  },
  G: {
    w: 0.7,
    seg: [
      [0.04, 0.34, 0.04, 0.66],
      [0.68, 0.66, 0.68, 0.52],
      [0.68, 0.52, 0.4, 0.52],
    ],
    arc: [
      [0.38, 0.34, 0.34, -Math.PI, -0.16 * Math.PI],
      [0.38, 0.66, 0.34, 0, Math.PI],
    ],
  },
  H: {
    w: 0.68,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.62, 0, 0.62, 1],
      [0.06, 0.49, 0.62, 0.49],
    ],
  },
  I: {
    w: 0.24,
    seg: [[0.12, 0, 0.12, 1]],
  },
  J: {
    w: 0.56,
    seg: [[0.5, 0, 0.5, 0.7]],
    arc: [[0.26, 0.7, 0.24, 0, 0.85 * Math.PI]],
  },
  K: {
    w: 0.66,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.6, 0, 0.08, 0.54],
      [0.24, 0.4, 0.62, 1],
    ],
  },
  L: {
    w: 0.56,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 1, 0.54, 1],
    ],
  },
  M: {
    w: 0.84,
    seg: [
      [0.06, 1, 0.06, 0.02],
      [0.06, 0.02, 0.42, 0.68],
      [0.42, 0.68, 0.78, 0.02],
      [0.78, 0.02, 0.78, 1],
    ],
  },
  N: {
    w: 0.68,
    seg: [
      [0.06, 1, 0.06, 0.02],
      [0.06, 0.02, 0.62, 0.98],
      [0.62, 0.98, 0.62, 0],
    ],
  },
  O: {
    w: 0.72,
    seg: [
      [0.04, 0.34, 0.04, 0.66],
      [0.68, 0.34, 0.68, 0.66],
    ],
    arc: [
      [0.36, 0.34, 0.32, -Math.PI, 0],
      [0.36, 0.66, 0.32, 0, Math.PI],
    ],
  },
  P: {
    w: 0.64,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 0, 0.35, 0],
      [0.06, 0.54, 0.35, 0.54],
    ],
    arc: [[0.35, 0.27, 0.27, -Math.PI / 2, Math.PI / 2]],
  },
  Q: {
    w: 0.72,
    seg: [
      [0.04, 0.34, 0.04, 0.66],
      [0.68, 0.34, 0.68, 0.66],
      [0.44, 0.74, 0.7, 1.02],
    ],
    arc: [
      [0.36, 0.34, 0.32, -Math.PI, 0],
      [0.36, 0.66, 0.32, 0, Math.PI],
    ],
  },
  R: {
    w: 0.66,
    seg: [
      [0.06, 0, 0.06, 1],
      [0.06, 0, 0.35, 0],
      [0.06, 0.54, 0.35, 0.54],
      [0.36, 0.54, 0.62, 1],
    ],
    arc: [[0.35, 0.27, 0.27, -Math.PI / 2, Math.PI / 2]],
  },
  S: {
    w: 0.62,
    seg: [[0.14, 0.42, 0.48, 0.58]],
    arc: [
      [0.31, 0.24, 0.24, 0.7 * Math.PI, 1.9 * Math.PI],
      [0.31, 0.74, 0.26, -0.3 * Math.PI, 0.88 * Math.PI],
    ],
  },
  T: {
    w: 0.62,
    seg: [
      [0.03, 0, 0.59, 0],
      [0.31, 0, 0.31, 1],
    ],
  },
  U: {
    w: 0.68,
    seg: [
      [0.05, 0, 0.05, 0.68],
      [0.63, 0, 0.63, 0.68],
    ],
    arc: [[0.34, 0.68, 0.29, 0, Math.PI]],
  },
  V: {
    w: 0.68,
    seg: [
      [0.04, 0, 0.34, 0.98],
      [0.34, 0.98, 0.64, 0],
    ],
  },
  W: {
    w: 0.92,
    seg: [
      [0.04, 0, 0.24, 0.98],
      [0.24, 0.98, 0.46, 0.28],
      [0.46, 0.28, 0.68, 0.98],
      [0.68, 0.98, 0.88, 0],
    ],
  },
  X: {
    w: 0.64,
    seg: [
      [0.06, 0, 0.58, 1],
      [0.58, 0, 0.06, 1],
    ],
  },
  Y: {
    w: 0.64,
    seg: [
      [0.05, 0, 0.32, 0.52],
      [0.59, 0, 0.32, 0.52],
      [0.32, 0.52, 0.32, 1],
    ],
  },
  Z: {
    w: 0.6,
    seg: [
      [0.05, 0, 0.55, 0],
      [0.55, 0, 0.05, 1],
      [0.05, 1, 0.55, 1],
    ],
  },
  0: {
    w: 0.62,
    seg: [
      [0.06, 0.28, 0.06, 0.72],
      [0.56, 0.28, 0.56, 0.72],
    ],
    arc: [
      [0.31, 0.28, 0.25, -Math.PI, 0],
      [0.31, 0.72, 0.25, 0, Math.PI],
    ],
  },
  1: {
    w: 0.44,
    seg: [
      [0.12, 0.2, 0.28, 0.02],
      [0.28, 0.02, 0.28, 1],
      [0.1, 1, 0.42, 1],
    ],
  },
  2: {
    w: 0.58,
    seg: [
      [0.5, 0.4, 0.06, 1],
      [0.06, 1, 0.54, 1],
    ],
    arc: [[0.3, 0.25, 0.25, -0.88 * Math.PI, 0.25 * Math.PI]],
  },
  3: {
    w: 0.58,
    seg: [[0.24, 0.48, 0.32, 0.48]],
    arc: [
      [0.29, 0.24, 0.24, -0.85 * Math.PI, Math.PI / 2],
      [0.29, 0.74, 0.26, -Math.PI / 2, 0.85 * Math.PI],
    ],
  },
  4: {
    w: 0.62,
    seg: [
      [0.44, 1, 0.44, 0.02],
      [0.44, 0.02, 0.05, 0.7],
      [0.05, 0.7, 0.58, 0.7],
    ],
  },
  5: {
    w: 0.58,
    seg: [
      [0.5, 0, 0.1, 0],
      [0.1, 0, 0.08, 0.44],
    ],
    arc: [[0.28, 0.68, 0.3, -0.78 * Math.PI, 0.82 * Math.PI]],
  },
  6: {
    w: 0.6,
    seg: [[0.06, 0.36, 0.06, 0.7]],
    arc: [
      [0.34, 0.34, 0.28, -Math.PI, -0.15 * Math.PI],
      [0.31, 0.72, 0.27, 0, Math.PI * 2],
    ],
  },
  7: {
    w: 0.56,
    seg: [
      [0.04, 0, 0.52, 0],
      [0.52, 0, 0.18, 1],
    ],
  },
  8: {
    w: 0.6,
    arc: [
      [0.3, 0.24, 0.22, 0, Math.PI * 2],
      [0.3, 0.73, 0.26, 0, Math.PI * 2],
    ],
  },
  9: {
    w: 0.6,
    seg: [[0.56, 0.28, 0.56, 0.66]],
    arc: [
      [0.31, 0.28, 0.26, 0, Math.PI * 2],
      [0.28, 0.66, 0.28, 0, 0.85 * Math.PI],
    ],
  },
  '.': {
    w: 0.22,
    seg: [[0.11, 0.94, 0.11, 1]],
  },
  '-': {
    w: 0.4,
    seg: [[0.06, 0.52, 0.34, 0.52]],
  },
  '/': {
    w: 0.44,
    seg: [[0.38, 0, 0.06, 1]],
  },
  '+': {
    w: 0.52,
    seg: [
      [0.26, 0.24, 0.26, 0.76],
      [0.04, 0.5, 0.48, 0.5],
    ],
  },
  '&': {
    w: 0.66,
    seg: [
      [0.18, 0.42, 0.6, 1],
      [0.6, 0.58, 0.42, 0.88],
    ],
    arc: [
      [0.28, 0.22, 0.18, -Math.PI, Math.PI * 0.7],
      [0.28, 0.74, 0.24, 0.2 * Math.PI, 1.3 * Math.PI],
    ],
  },
  '·': {
    w: 0.24,
    seg: [[0.12, 0.48, 0.12, 0.52]],
  },
  ' ': { w: 0.36 },
};

class AntiAliasedCanvas {
  constructor(width, height, initialRgb = PAPER_PALETTE.bg) {
    this.width = width;
    this.height = height;
    this.data = new Float32Array(width * height * 3);
    for (let i = 0; i < width * height; i++) {
      const idx = i * 3;
      this.data[idx] = initialRgb[0];
      this.data[idx + 1] = initialRgb[1];
      this.data[idx + 2] = initialRgb[2];
    }
  }

  blendPixel(x, y, rgb, alpha) {
    if (alpha <= 0 || x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    const a = clamp(alpha, 0, 1);
    const idx = (y * this.width + x) * 3;
    const inv = 1 - a;
    this.data[idx] = this.data[idx] * inv + rgb[0] * a;
    this.data[idx + 1] = this.data[idx + 1] * inv + rgb[1] * a;
    this.data[idx + 2] = this.data[idx + 2] * inv + rgb[2] * a;
  }

  getPixel(x, y) {
    const px = clamp(x, 0, this.width - 1);
    const py = clamp(y, 0, this.height - 1);
    const idx = (py * this.width + px) * 3;
    return [this.data[idx], this.data[idx + 1], this.data[idx + 2]];
  }

  fillLinearGradient(x, y, w, h, topRgb, bottomRgb, rightFadeRgb = null, rightFadePx = 0) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      const ty = h > 1 ? (py - y) / (h - 1) : 0;
      const r = topRgb[0] * (1 - ty) + bottomRgb[0] * ty;
      const g = topRgb[1] * (1 - ty) + bottomRgb[1] * ty;
      const b = topRgb[2] * (1 - ty) + bottomRgb[2] * ty;
      for (let px = x0; px < x1; px++) {
        let rr = r;
        let gg = g;
        let bb = b;
        if (rightFadeRgb && rightFadePx > 0 && px >= x + w - rightFadePx) {
          const ft = smoothstep(x + w - rightFadePx, x + w - 1, px);
          rr = rr * (1 - ft) + rightFadeRgb[0] * ft;
          gg = gg * (1 - ft) + rightFadeRgb[1] * ft;
          bb = bb * (1 - ft) + rightFadeRgb[2] * ft;
        }
        const idx = (py * this.width + px) * 3;
        this.data[idx] = rr;
        this.data[idx + 1] = gg;
        this.data[idx + 2] = bb;
      }
    }
  }

  fillRect(x, y, w, h, rgb, alpha = 1) {
    const x0 = Math.max(0, Math.floor(x));
    const y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.width, Math.ceil(x + w));
    const y1 = Math.min(this.height, Math.ceil(y + h));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        this.blendPixel(px, py, rgb, alpha);
      }
    }
  }

  fillRoundedRect(x, y, w, h, radius, rgb, alpha = 1) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const hw = w / 2;
    const hh = h / 2;
    const r = Math.min(radius, hw, hh);
    const x0 = Math.max(0, Math.floor(x - 1));
    const y0 = Math.max(0, Math.floor(y - 1));
    const x1 = Math.min(this.width, Math.ceil(x + w + 1));
    const y1 = Math.min(this.height, Math.ceil(y + h + 1));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const d = sdRoundedBox(px + 0.5, py + 0.5, cx, cy, hw, hh, r);
        const cov = 1 - smoothstep(-0.65, 0.65, d);
        this.blendPixel(px, py, rgb, cov * alpha);
      }
    }
  }

  strokeRoundedRect(x, y, w, h, radius, strokeWidth, rgb, alpha = 1) {
    const cx = x + w / 2;
    const cy = y + h / 2;
    const hw = w / 2;
    const hh = h / 2;
    const r = Math.min(radius, hw, hh);
    const halfStroke = strokeWidth / 2;
    const margin = Math.ceil(halfStroke + 2);
    const x0 = Math.max(0, Math.floor(x - margin));
    const y0 = Math.max(0, Math.floor(y - margin));
    const x1 = Math.min(this.width, Math.ceil(x + w + margin));
    const y1 = Math.min(this.height, Math.ceil(y + h + margin));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const d = Math.abs(sdRoundedBox(px + 0.5, py + 0.5, cx, cy, hw, hh, r)) - halfStroke;
        const cov = 1 - smoothstep(-0.65, 0.65, d);
        this.blendPixel(px, py, rgb, cov * alpha);
      }
    }
  }

  fillShadowRoundedRect(x, y, w, h, radius, blur, offsetY, rgb, maxAlpha) {
    const cx = x + w / 2;
    const cy = y + offsetY + h / 2;
    const hw = w / 2;
    const hh = h / 2;
    const r = Math.min(radius, hw, hh);
    const pad = Math.ceil(blur + 2);
    const x0 = Math.max(0, Math.floor(x - pad));
    const y0 = Math.max(0, Math.floor(y + offsetY - pad));
    const x1 = Math.min(this.width, Math.ceil(x + w + pad));
    const y1 = Math.min(this.height, Math.ceil(y + offsetY + h + pad));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const d = sdRoundedBox(px + 0.5, py + 0.5, cx, cy, hw, hh, r);
        if (d > blur) continue;
        const falloff = d <= 0 ? 1 : Math.pow(1 - d / blur, 2);
        this.blendPixel(px, py, rgb, falloff * maxAlpha);
      }
    }
  }

  fillCircle(cx, cy, radius, rgb, alpha = 1) {
    const x0 = Math.max(0, Math.floor(cx - radius - 1));
    const y0 = Math.max(0, Math.floor(cy - radius - 1));
    const x1 = Math.min(this.width, Math.ceil(cx + radius + 1));
    const y1 = Math.min(this.height, Math.ceil(cy + radius + 1));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const d = Math.hypot(px + 0.5 - cx, py + 0.5 - cy) - radius;
        const cov = 1 - smoothstep(-0.65, 0.65, d);
        this.blendPixel(px, py, rgb, cov * alpha);
      }
    }
  }

  fillM3EClover(cx, cy, baseR, amp, lobes, phase, rgb, alpha = 1) {
    const maxR = baseR + amp + 2;
    const x0 = Math.max(0, Math.floor(cx - maxR));
    const y0 = Math.max(0, Math.floor(cy - maxR));
    const x1 = Math.min(this.width, Math.ceil(cx + maxR));
    const y1 = Math.min(this.height, Math.ceil(cy + maxR));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const dx = px + 0.5 - cx;
        const dy = py + 0.5 - cy;
        const r = Math.hypot(dx, dy);
        const theta = Math.atan2(dy, dx);
        const target = baseR + amp * Math.cos(lobes * (theta - phase));
        const cov = 1 - smoothstep(-0.75, 0.75, r - target);
        this.blendPixel(px, py, rgb, cov * alpha);
      }
    }
  }

  fillSegmentCapsule(ax, ay, bx, by, strokeWidth, rgb, alpha = 1) {
    const half = strokeWidth / 2;
    const pad = Math.ceil(half + 1.5);
    const x0 = Math.max(0, Math.floor(Math.min(ax, bx) - pad));
    const y0 = Math.max(0, Math.floor(Math.min(ay, by) - pad));
    const x1 = Math.min(this.width, Math.ceil(Math.max(ax, bx) + pad));
    const y1 = Math.min(this.height, Math.ceil(Math.max(ay, by) + pad));
    for (let py = y0; py < y1; py++) {
      for (let px = x0; px < x1; px++) {
        const d = distToSegment(px + 0.5, py + 0.5, ax, ay, bx, by) - half;
        const cov = 1 - smoothstep(-0.6, 0.6, d);
        this.blendPixel(px, py, rgb, cov * alpha);
      }
    }
  }
}

export function createBmpBuffer(width, height, getPixelRgb) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelDataSize = rowSize * height;
  const fileSize = 54 + pixelDataSize;
  const buffer = Buffer.alloc(fileSize);

  buffer.write('BM', 0);
  buffer.writeUInt32LE(fileSize, 2);
  buffer.writeUInt16LE(0, 6);
  buffer.writeUInt16LE(0, 8);
  buffer.writeUInt32LE(54, 10);

  buffer.writeUInt32LE(40, 14);
  buffer.writeInt32LE(width, 18);
  buffer.writeInt32LE(height, 22);
  buffer.writeUInt16LE(1, 26);
  buffer.writeUInt16LE(24, 28);
  buffer.writeUInt32LE(0, 30);
  buffer.writeUInt32LE(pixelDataSize, 34);
  buffer.writeInt32LE(5670, 38); // 144 DPI (2x HiDPI)
  buffer.writeInt32LE(5670, 42);
  buffer.writeUInt32LE(0, 46);
  buffer.writeUInt32LE(0, 50);

  let offset = 54;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = getPixelRgb(x, y);
      buffer.writeUInt8(clamp(Math.round(b), 0, 255), offset++);
      buffer.writeUInt8(clamp(Math.round(g), 0, 255), offset++);
      buffer.writeUInt8(clamp(Math.round(r), 0, 255), offset++);
    }
    const padding = rowSize - width * 3;
    for (let p = 0; p < padding; p++) {
      buffer.writeUInt8(0, offset++);
    }
  }
  return buffer;
}

export function measureVectorText(text, height, tracking = 0.16) {
  const upper = text.toUpperCase();
  if (!upper.length) return 0;
  let width = 0;
  for (let i = 0; i < upper.length; i++) {
    const glyph = GLYPHS[upper[i]] ?? GLYPHS[' '];
    width += glyph.w * height;
    if (i < upper.length - 1) width += tracking * height;
  }
  return width;
}

export function drawVectorText(
  canvas,
  text,
  x,
  y,
  height,
  strokeWidth,
  rgb,
  { tracking = 0.16, alpha = 1 } = {},
) {
  const upper = text.toUpperCase();
  const halfStroke = strokeWidth / 2;
  let cursorX = x;

  for (let i = 0; i < upper.length; i++) {
    const glyph = GLYPHS[upper[i]] ?? GLYPHS[' '];
    const glyphW = glyph.w * height;
    const pad = Math.ceil(halfStroke + 2);
    const x0 = Math.max(0, Math.floor(cursorX - pad));
    const y0 = Math.max(0, Math.floor(y - pad));
    const x1 = Math.min(canvas.width, Math.ceil(cursorX + glyphW + pad));
    const y1 = Math.min(canvas.height, Math.ceil(y + height + pad));

    const segs = glyph.seg ?? [];
    const arcs = glyph.arc ?? [];
    if (segs.length > 0 || arcs.length > 0) {
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const sx = px + 0.5;
          const sy = py + 0.5;
          let minDist = Infinity;
          for (const [ax, ay, bx, by] of segs) {
            const d = distToSegment(
              sx,
              sy,
              cursorX + ax * height,
              y + ay * height,
              cursorX + bx * height,
              y + by * height,
            );
            if (d < minDist) minDist = d;
          }
          for (const [cx, cy, r, a0, a1] of arcs) {
            const d = distToArc(sx, sy, cursorX + cx * height, y + cy * height, r * height, a0, a1);
            if (d < minDist) minDist = d;
          }
          const cov = 1 - smoothstep(-0.6, 0.6, minDist - halfStroke);
          if (cov > 0) canvas.blendPixel(px, py, rgb, cov * alpha);
        }
      }
    }

    cursorX += glyphW + tracking * height;
  }
}

function drawBookEmblem(canvas, x, y, size, muted = false) {
  const bg = muted ? PAPER_PALETTE.containerHigh : PAPER_PALETTE.primaryContainer;
  const border = muted ? PAPER_PALETTE.outlineVariant : [244, 184, 196];
  const bookmark = muted ? PAPER_PALETTE.outline : PAPER_PALETTE.primary;
  const pageBg = PAPER_PALETTE.cardLowest;
  const lineInk = PAPER_PALETTE.outlineVariant;

  canvas.fillShadowRoundedRect(x, y, size, size, size * 0.28, 8, 2, PAPER_PALETTE.ink, 0.06);
  canvas.fillRoundedRect(x, y, size, size, size * 0.28, bg, 1);
  canvas.strokeRoundedRect(x, y, size, size, size * 0.28, 1.2, border, 0.9);

  // Open two-page book spread
  const padX = size * 0.19;
  const padTop = size * 0.23;
  const bookH = size * 0.54;
  const spineGap = Math.max(2, size * 0.045);
  const pageW = (size - padX * 2 - spineGap) / 2;
  const leftX = x + padX;
  const rightX = leftX + pageW + spineGap;

  canvas.fillRoundedRect(leftX, y + padTop, pageW, bookH, size * 0.06, pageBg, 1);
  canvas.fillRoundedRect(rightX, y + padTop, pageW, bookH, size * 0.06, pageBg, 1);
  canvas.strokeRoundedRect(leftX, y + padTop, pageW, bookH, size * 0.06, 1, PAPER_PALETTE.outlineVariant, 0.65);
  canvas.strokeRoundedRect(rightX, y + padTop, pageW, bookH, size * 0.06, 1, PAPER_PALETTE.outlineVariant, 0.65);

  // Editorial text rules inside pages
  const stroke = Math.max(1.4, size * 0.036);
  for (let row = 0; row < 3; row++) {
    const ly = y + padTop + bookH * (0.28 + row * 0.22);
    const len = row === 2 ? pageW * 0.5 : pageW * 0.64;
    canvas.fillSegmentCapsule(leftX + pageW * 0.18, ly, leftX + pageW * 0.18 + len, ly, stroke, lineInk, 0.95);
    if (row > 0) {
      canvas.fillSegmentCapsule(
        rightX + pageW * 0.18,
        ly,
        rightX + pageW * 0.18 + (row === 2 ? pageW * 0.45 : pageW * 0.64),
        ly,
        stroke,
        lineInk,
        0.95,
      );
    }
  }

  // Swallowtail bookmark ribbon on right page
  const bmX = rightX + pageW * 0.32;
  const bmW = Math.max(6, pageW * 0.42);
  const bmTop = y + size * 0.16;
  const bmMid = y + padTop + bookH * 0.42;
  const bmTip = bmMid + size * 0.1;
  const x0 = Math.floor(bmX);
  const x1 = Math.ceil(bmX + bmW);
  const cx = bmX + bmW / 2;
  for (let py = Math.floor(bmTop); py <= Math.ceil(bmTip); py++) {
    for (let px = x0; px <= x1; px++) {
      const sx = px + 0.5;
      const sy = py + 0.5;
      if (sx < bmX || sx > bmX + bmW || sy < bmTop || sy > bmTip) continue;
      if (sy > bmMid) {
        const notchY = bmTip - Math.abs(sx - cx) * ((bmTip - bmMid) / (bmW / 2));
        if (sy > notchY) continue;
      }
      canvas.blendPixel(px, py, bookmark, 1);
    }
  }
}

function drawPillTag(canvas, x, y, text, height, bgRgb, textRgb) {
  const padX = 12;
  const textH = 9.5;
  const textW = measureVectorText(text, textH, 0.16);
  const pillW = Math.ceil(textW + padX * 2);
  canvas.fillRoundedRect(x, y, pillW, height, height / 2, bgRgb, 1);
  drawVectorText(canvas, text, x + padX, y + (height - textH) / 2, textH, 1.55, textRgb, {
    tracking: 0.16,
  });
  return pillW;
}

function drawFeatureCard(canvas, x, y, w, h, accentBg, accentDot, title, subtitle) {
  canvas.fillShadowRoundedRect(x, y, w, h, 18, 12, 3, PAPER_PALETTE.ink, 0.055);
  canvas.fillRoundedRect(x, y, w, h, 18, PAPER_PALETTE.cardLowest, 0.96);
  canvas.strokeRoundedRect(x, y, w, h, 18, 1.1, PAPER_PALETTE.outlineVariant, 0.85);

  // Soft tonal badge circle on left
  canvas.fillRoundedRect(x + 14, y + 18, 34, 34, 12, accentBg, 1);
  canvas.fillCircle(x + 31, y + 35, 6.5, accentDot, 1);

  // Title & subtitle strictly measured within card bounds (inner width = w - 70)
  drawVectorText(canvas, title, x + 60, y + 19, 13, 2.05, PAPER_PALETTE.ink, {
    tracking: 0.13,
  });
  drawVectorText(canvas, subtitle, x + 60, y + 41, 9.5, 1.45, PAPER_PALETTE.inkMuted, {
    tracking: 0.14,
  });
}

export function generateInstallerSidebar(version = packageJson.version) {
  const { width, height } = SIDEBAR_SIZE;
  const canvas = new AntiAliasedCanvas(width, height, PAPER_PALETTE.bg);

  // Seamless warm paper surface blending cleanly into MUI_BGCOLOR #fdfbf7 at right edge
  canvas.fillLinearGradient(
    0,
    0,
    width,
    height,
    PAPER_PALETTE.bgWarmTop,
    PAPER_PALETTE.bgWarmBottom,
    PAPER_PALETTE.bg,
    18,
  );
  canvas.fillM3EClover(292, 62, 68, 15, 4, Math.PI / 8, PAPER_PALETTE.primaryContainer, 0.42);
  canvas.fillM3EClover(36, 540, 56, 13, 4, 0, PAPER_PALETTE.tertiaryContainer, 0.48);

  // Vertical hairline divider near right edge while keeping x = width-1 exact #fdfbf7
  canvas.fillRect(width - 2, 24, 1, height - 48, PAPER_PALETTE.outlineVariant, 0.55);

  // Top hero brand emblem + wordmark
  drawBookEmblem(canvas, 24, 28, 60, false);
  drawVectorText(canvas, 'LUMIREAD', 98, 34, 21, 3.2, PAPER_PALETTE.ink, { tracking: 0.15 });
  drawPillTag(
    canvas,
    98,
    65,
    'LUMEN MENTIS',
    21,
    PAPER_PALETTE.primaryContainer,
    PAPER_PALETTE.onPrimaryContainer,
  );

  // Subtle horizontal editorial divider
  canvas.fillRect(24, 114, 280, 1, PAPER_PALETTE.outlineVariant, 0.75);

  // M3E Tonal Feature Cards
  drawFeatureCard(
    canvas,
    24,
    136,
    280,
    76,
    PAPER_PALETTE.primaryContainer,
    PAPER_PALETTE.primary,
    'MARKDOWN + EPUB',
    'KATEX  MERMAID  PAGED',
  );
  drawFeatureCard(
    canvas,
    24,
    228,
    280,
    76,
    PAPER_PALETTE.tertiaryContainer,
    PAPER_PALETTE.amberAccent,
    'VAULT + ARCHIVES',
    'TXT  HTML  MHTML',
  );
  drawFeatureCard(
    canvas,
    24,
    320,
    280,
    76,
    PAPER_PALETTE.secondaryContainer,
    PAPER_PALETTE.inkMuted,
    'M3E READING CRAFT',
    '5 THEMES  TTS  NOTES',
  );

  // Compact offline guarantee banner
  canvas.fillRoundedRect(24, 424, 280, 74, 18, PAPER_PALETTE.cardLow, 0.95);
  canvas.strokeRoundedRect(24, 424, 280, 74, 18, 1, PAPER_PALETTE.outlineVariant, 0.75);
  canvas.fillCircle(42, 449, 4.5, PAPER_PALETTE.primary, 1);
  drawVectorText(canvas, 'OFFLINE DESKTOP', 56, 443, 11.5, 1.85, PAPER_PALETTE.ink, {
    tracking: 0.14,
  });
  drawVectorText(canvas, 'LOCAL INDEXEDDB  SANDBOX', 56, 467, 9, 1.4, PAPER_PALETTE.inkMuted, {
    tracking: 0.12,
  });

  // Footer rule + version pill
  canvas.fillRect(24, 540, 280, 1, PAPER_PALETTE.outlineVariant, 0.75);
  drawPillTag(
    canvas,
    24,
    562,
    `V${version}  X64`,
    22,
    PAPER_PALETTE.secondaryContainer,
    PAPER_PALETTE.ink,
  );
  drawVectorText(canvas, 'SETUP', 246, 567, 11, 1.8, PAPER_PALETTE.primary, { tracking: 0.16 });

  return createBmpBuffer(width, height, (x, y) => canvas.getPixel(x, y));
}

export function generateUninstallerSidebar(version = packageJson.version) {
  const { width, height } = SIDEBAR_SIZE;
  const canvas = new AntiAliasedCanvas(width, height, PAPER_PALETTE.bg);

  canvas.fillLinearGradient(
    0,
    0,
    width,
    height,
    PAPER_PALETTE.stoneTop,
    PAPER_PALETTE.stoneBottom,
    PAPER_PALETTE.bg,
    18,
  );
  canvas.fillM3EClover(290, 66, 62, 13, 4, Math.PI / 8, PAPER_PALETTE.secondaryContainer, 0.55);
  canvas.fillRect(width - 2, 24, 1, height - 48, PAPER_PALETTE.outlineVariant, 0.55);

  drawBookEmblem(canvas, 24, 28, 60, true);
  drawVectorText(canvas, 'LUMIREAD', 98, 34, 21, 3.2, PAPER_PALETTE.ink, { tracking: 0.15 });
  drawPillTag(canvas, 98, 65, 'UNINSTALLER', 21, PAPER_PALETTE.containerHigh, PAPER_PALETTE.inkMuted);

  canvas.fillRect(24, 114, 280, 1, PAPER_PALETTE.outlineVariant, 0.75);

  // Summary card
  canvas.fillShadowRoundedRect(24, 140, 280, 176, 18, 12, 3, PAPER_PALETTE.ink, 0.05);
  canvas.fillRoundedRect(24, 140, 280, 176, 18, PAPER_PALETTE.cardLowest, 0.96);
  canvas.strokeRoundedRect(24, 140, 280, 176, 18, 1.1, PAPER_PALETTE.outlineVariant, 0.85);

  drawVectorText(canvas, 'CLEAN REMOVAL', 44, 162, 13.5, 2.1, PAPER_PALETTE.ink, {
    tracking: 0.14,
  });
  drawVectorText(canvas, 'PROGRAM FILES', 44, 194, 10, 1.5, PAPER_PALETTE.inkMuted, {
    tracking: 0.14,
  });
  drawVectorText(canvas, 'SHORTCUTS  MENUS', 44, 218, 10, 1.5, PAPER_PALETTE.inkMuted, {
    tracking: 0.14,
  });
  drawPillTag(canvas, 44, 254, 'LOCAL DATA KEPT', 24, PAPER_PALETTE.sageBg, PAPER_PALETTE.sageText);

  canvas.fillRect(24, 540, 280, 1, PAPER_PALETTE.outlineVariant, 0.75);
  drawPillTag(
    canvas,
    24,
    562,
    `V${version}  X64`,
    22,
    PAPER_PALETTE.secondaryContainer,
    PAPER_PALETTE.inkMuted,
  );
  drawVectorText(canvas, 'LUMIREAD', 208, 567, 11, 1.75, PAPER_PALETTE.inkMuted, { tracking: 0.14 });

  return createBmpBuffer(width, height, (x, y) => canvas.getPixel(x, y));
}

export function generateInstallerHeader(version = packageJson.version) {
  const { width, height } = HEADER_SIZE;
  const canvas = new AntiAliasedCanvas(width, height, PAPER_PALETTE.bg);

  // Subtle decorative clover on right margin while keeping seamless #fdfbf7 edges
  canvas.fillM3EClover(286, 22, 46, 10, 4, Math.PI / 6, PAPER_PALETTE.primaryContainer, 0.42);
  drawBookEmblem(canvas, 22, 31, 52, false);
  drawVectorText(canvas, 'LUMIREAD', 88, 33, 19, 2.9, PAPER_PALETTE.ink, { tracking: 0.14 });
  drawPillTag(
    canvas,
    88,
    62,
    `V${version}  INSTALLER`,
    20,
    PAPER_PALETTE.primaryContainer,
    PAPER_PALETTE.onPrimaryContainer,
  );

  return createBmpBuffer(width, height, (x, y) => canvas.getPixel(x, y));
}

const isCliEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isCliEntry) {
  fs.writeFileSync(path.join(buildDir, 'installerSidebar.bmp'), generateInstallerSidebar());
  fs.writeFileSync(path.join(buildDir, 'uninstallerSidebar.bmp'), generateUninstallerSidebar());
  fs.writeFileSync(path.join(buildDir, 'installerHeader.bmp'), generateInstallerHeader());
  console.log('Successfully generated M3E Paper Warm Editorial installer bitmaps in build/.');
}
