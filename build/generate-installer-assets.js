import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const buildDir = __dirname;

// Keep the installer footer version in sync with the application version.
const packageJson = JSON.parse(
  fs.readFileSync(new URL('../package.json', import.meta.url), 'utf-8'),
);

/**
 * Creates a 24-bit BMP Buffer from an RGB pixel grid
 */
function createBmpBuffer(width, height, getPixelRgb) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelDataSize = rowSize * height;
  const fileSize = 54 + pixelDataSize;

  const buffer = Buffer.alloc(fileSize);

  // --- BMP Header (14 bytes) ---
  buffer.write('BM', 0); // Signature
  buffer.writeUInt32LE(fileSize, 2); // File size
  buffer.writeUInt16LE(0, 6); // Reserved 1
  buffer.writeUInt16LE(0, 8); // Reserved 2
  buffer.writeUInt32LE(54, 10); // Offset to pixel data

  // --- DIB Header (BITMAPINFOHEADER, 40 bytes) ---
  buffer.writeUInt32LE(40, 14); // Header size
  buffer.writeInt32LE(width, 18); // Image width
  buffer.writeInt32LE(height, 22); // Image height (positive = bottom-up)
  buffer.writeUInt16LE(1, 26); // Color planes
  buffer.writeUInt16LE(24, 28); // Bits per pixel (24-bit RGB)
  buffer.writeUInt32LE(0, 30); // Compression (0 = BI_RGB)
  buffer.writeUInt32LE(pixelDataSize, 34); // Image data size
  buffer.writeInt32LE(2835, 38); // Horizontal resolution (72 DPI)
  buffer.writeInt32LE(2835, 42); // Vertical resolution (72 DPI)
  buffer.writeUInt32LE(0, 46); // Palette colors
  buffer.writeUInt32LE(0, 50); // Important colors

  // --- Pixel Data (Bottom-Up, BGR format) ---
  let offset = 54;
  for (let y = height - 1; y >= 0; y--) {
    for (let x = 0; x < width; x++) {
      const [r, g, b] = getPixelRgb(x, y);
      buffer.writeUInt8(Math.max(0, Math.min(255, Math.round(b))), offset++);
      buffer.writeUInt8(Math.max(0, Math.min(255, Math.round(g))), offset++);
      buffer.writeUInt8(Math.max(0, Math.min(255, Math.round(r))), offset++);
    }
    // Row padding to multiple of 4
    const padding = rowSize - width * 3;
    for (let p = 0; p < padding; p++) {
      buffer.writeUInt8(0, offset++);
    }
  }

  return buffer;
}

// 5x7 Bitmapped Font definition for ultra-crisp typography in pixel buffer
const FONT_5X7 = {
  'A': [0x0c, 0x12, 0x12, 0x1e, 0x12, 0x12, 0x12],
  'B': [0x1c, 0x12, 0x12, 0x1c, 0x12, 0x12, 0x1c],
  'C': [0x0e, 0x10, 0x10, 0x10, 0x10, 0x10, 0x0e],
  'D': [0x1c, 0x12, 0x12, 0x12, 0x12, 0x12, 0x1c],
  'E': [0x1e, 0x10, 0x10, 0x1c, 0x10, 0x10, 0x1e],
  'F': [0x1e, 0x10, 0x10, 0x1c, 0x10, 0x10, 0x10],
  'G': [0x0e, 0x10, 0x10, 0x16, 0x12, 0x12, 0x0e],
  'H': [0x12, 0x12, 0x12, 0x1e, 0x12, 0x12, 0x12],
  'I': [0x0e, 0x04, 0x04, 0x04, 0x04, 0x04, 0x0e],
  'J': [0x02, 0x02, 0x02, 0x02, 0x12, 0x12, 0x0c],
  'K': [0x12, 0x14, 0x18, 0x10, 0x18, 0x14, 0x12],
  'L': [0x10, 0x10, 0x10, 0x10, 0x10, 0x10, 0x1e],
  'M': [0x11, 0x1b, 0x15, 0x11, 0x11, 0x11, 0x11],
  'N': [0x11, 0x19, 0x15, 0x13, 0x11, 0x11, 0x11],
  'O': [0x0e, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'P': [0x1e, 0x11, 0x11, 0x1e, 0x10, 0x10, 0x10],
  'Q': [0x0e, 0x11, 0x11, 0x11, 0x15, 0x12, 0x0d],
  'R': [0x1e, 0x11, 0x11, 0x1e, 0x14, 0x12, 0x11],
  'S': [0x0e, 0x11, 0x10, 0x0e, 0x01, 0x11, 0x0e],
  'T': [0x1f, 0x04, 0x04, 0x04, 0x04, 0x04, 0x04],
  'U': [0x11, 0x11, 0x11, 0x11, 0x11, 0x11, 0x0e],
  'V': [0x11, 0x11, 0x11, 0x11, 0x11, 0x0a, 0x04],
  'W': [0x11, 0x11, 0x11, 0x15, 0x15, 0x1b, 0x11],
  'X': [0x11, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x11],
  'Y': [0x11, 0x11, 0x0a, 0x04, 0x04, 0x04, 0x04],
  'Z': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x10, 0x1f],
  '0': [0x0e, 0x11, 0x13, 0x15, 0x19, 0x11, 0x0e],
  '1': [0x04, 0x0c, 0x04, 0x04, 0x04, 0x04, 0x0e],
  '2': [0x0e, 0x11, 0x01, 0x06, 0x08, 0x10, 0x1f],
  '3': [0x1f, 0x02, 0x04, 0x02, 0x01, 0x11, 0x0e],
  '4': [0x02, 0x06, 0x0a, 0x12, 0x1f, 0x02, 0x02],
  '5': [0x1f, 0x10, 0x1e, 0x01, 0x01, 0x11, 0x0e],
  '6': [0x06, 0x08, 0x10, 0x1e, 0x11, 0x11, 0x0e],
  '7': [0x1f, 0x01, 0x02, 0x04, 0x08, 0x08, 0x08],
  '8': [0x0e, 0x11, 0x11, 0x0e, 0x11, 0x11, 0x0e],
  '9': [0x0e, 0x11, 0x11, 0x0f, 0x01, 0x02, 0x0c],
  '/': [0x01, 0x02, 0x04, 0x08, 0x10, 0x00, 0x00],
  '-': [0x00, 0x00, 0x00, 0x1f, 0x00, 0x00, 0x00],
  '.': [0x00, 0x00, 0x00, 0x00, 0x00, 0x04, 0x04],
  ':': [0x00, 0x04, 0x04, 0x00, 0x04, 0x04, 0x00],
  ' ': [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  '&': [0x0c, 0x12, 0x14, 0x08, 0x15, 0x12, 0x0d],
  '+': [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00],
};

class CanvasBuffer {
  constructor(width, height, defaultColor = [9, 9, 11]) {
    this.width = width;
    this.height = height;
    this.pixels = new Array(width * height);
    for (let i = 0; i < this.pixels.length; i++) {
      this.pixels[i] = [...defaultColor];
    }
  }

  setPixel(x, y, rgb) {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return;
    const idx = Math.floor(y) * this.width + Math.floor(x);
    this.pixels[idx] = rgb;
  }

  getPixel(x, y) {
    if (x < 0 || x >= this.width || y < 0 || y >= this.height) return [9, 9, 11];
    const idx = Math.floor(y) * this.width + Math.floor(x);
    return this.pixels[idx] || [9, 9, 11];
  }

  fillRect(x, y, w, h, rgb) {
    for (let py = y; py < y + h; py++) {
      for (let px = x; px < x + w; px++) {
        this.setPixel(px, py, rgb);
      }
    }
  }

  drawHLine(x, y, len, rgb) {
    for (let px = x; px < x + len; px++) {
      this.setPixel(px, y, rgb);
    }
  }

  drawVLine(x, y, len, rgb) {
    for (let py = y; py < y + len; py++) {
      this.setPixel(x, py, rgb);
    }
  }

  drawRectBorder(x, y, w, h, rgb) {
    this.drawHLine(x, y, w, rgb);
    this.drawHLine(x, y + h - 1, w, rgb);
    this.drawVLine(x, y, h, rgb);
    this.drawVLine(x + w - 1, y, h, rgb);
  }

  drawText(text, startX, startY, scale = 1, color = [255, 255, 255]) {
    let curX = startX;
    const upper = text.toUpperCase();
    for (let i = 0; i < upper.length; i++) {
      const char = upper[i];
      const glyph = FONT_5X7[char] || FONT_5X7[' '];
      for (let row = 0; row < 7; row++) {
        const bits = glyph[row];
        for (let col = 0; col < 5; col++) {
          if ((bits >> (4 - col)) & 1) {
            this.fillRect(curX + col * scale, startY + row * scale, scale, scale, color);
          }
        }
      }
      curX += (5 + 1) * scale;
    }
  }
}

// Generate Installer Sidebar (164 x 314)
function generateInstallerSidebar() {
  const canvas = new CanvasBuffer(164, 314, [10, 10, 14]); // #0a0a0e zinc-950

  // 1. Decorative Swiss Grid Lines
  for (let x = 0; x < 164; x += 16) {
    for (let y = 0; y < 314; y += 16) {
      if ((x === 16 || x === 144) && y % 8 === 0) {
        canvas.setPixel(x, y, [28, 28, 36]);
      }
    }
  }

  // Left vertical accent rail
  canvas.fillRect(0, 0, 4, 314, [225, 29, 72]); // Swiss Red #e11d48 rail

  // 2. Header Brand Mark Block
  // Swiss Red Square (22x22)
  canvas.fillRect(18, 26, 22, 22, [225, 29, 72]);
  // Inner geometric white cross / glyph
  canvas.fillRect(26, 31, 6, 12, [255, 255, 255]);
  canvas.fillRect(23, 34, 12, 6, [255, 255, 255]);

  // Brand Name
  canvas.drawText('LUMI//READ', 46, 28, 2, [255, 255, 255]);
  canvas.drawText('STUDIO EDITION', 46, 46, 1, [150, 150, 160]);

  // Separator rule
  canvas.drawHLine(18, 62, 130, [40, 40, 50]);

  // 3. Middle Feature Cards (Swiss Design Grid)
  // Card 1: Markdown Engine
  canvas.fillRect(18, 76, 128, 54, [18, 18, 24]);
  canvas.drawRectBorder(18, 76, 128, 54, [45, 45, 60]);
  canvas.fillRect(18, 76, 3, 54, [225, 29, 72]); // Red accent
  canvas.drawText('MARKDOWN PRO', 28, 84, 1, [255, 255, 255]);
  canvas.drawText('KATEX + MERMAID', 28, 97, 1, [244, 236, 216]); // Paper cream
  canvas.drawText('SYNTAX HIGHLIGHT', 28, 110, 1, [140, 140, 155]);

  // Card 2: EPUB Dual Engine
  canvas.fillRect(18, 138, 128, 54, [18, 18, 24]);
  canvas.drawRectBorder(18, 138, 128, 54, [45, 45, 60]);
  canvas.fillRect(18, 138, 3, 54, [34, 197, 94]); // Emerald accent
  canvas.drawText('EPUB DUAL ENGINE', 28, 146, 1, [255, 255, 255]);
  canvas.drawText('SMART TOC & HIGHLIGHTS', 28, 159, 1, [180, 230, 200]);
  canvas.drawText('TTS VOICE NARRATION', 28, 172, 1, [140, 140, 155]);

  // Card 3: Performance & Typography
  canvas.fillRect(18, 200, 128, 50, [18, 18, 24]);
  canvas.drawRectBorder(18, 200, 128, 50, [45, 45, 60]);
  canvas.fillRect(18, 200, 3, 50, [59, 130, 246]); // Blue accent
  canvas.drawText('SWISS TYPOGRAPHY', 28, 208, 1, [255, 255, 255]);
  canvas.drawText('OFFLINE INDEXEDDB', 28, 221, 1, [190, 210, 245]);
  canvas.drawText('ZERO LATENCY DESKTOP', 28, 234, 1, [140, 140, 155]);

  // 4. Footer Telemetry
  canvas.drawHLine(18, 264, 130, [40, 40, 50]);
  canvas.drawText(`VER ${packageJson.version} // 64-BIT`, 18, 276, 1, [130, 130, 145]);
  canvas.drawText('SETUP WIZARD', 18, 290, 1, [225, 29, 72]);

  return createBmpBuffer(164, 314, (x, y) => canvas.getPixel(x, y));
}

// Generate Uninstaller Sidebar (164 x 314)
function generateUninstallerSidebar() {
  const canvas = new CanvasBuffer(164, 314, [10, 10, 14]);

  canvas.fillRect(0, 0, 4, 314, [120, 120, 135]); // Slate gray rail

  // Brand Header
  canvas.fillRect(18, 26, 22, 22, [120, 120, 135]);
  canvas.fillRect(26, 31, 6, 12, [255, 255, 255]);
  canvas.fillRect(23, 34, 12, 6, [255, 255, 255]);

  canvas.drawText('LUMI//READ', 46, 28, 2, [255, 255, 255]);
  canvas.drawText('UNINSTALLER', 46, 46, 1, [180, 180, 190]);

  canvas.drawHLine(18, 62, 130, [40, 40, 50]);

  // Notice card
  canvas.fillRect(18, 86, 128, 80, [18, 18, 24]);
  canvas.drawRectBorder(18, 86, 128, 80, [45, 45, 60]);
  canvas.drawText('CLEAN REMOVAL', 28, 98, 1, [255, 255, 255]);
  canvas.drawText('PROGRAM FILES', 28, 114, 1, [150, 150, 165]);
  canvas.drawText('SHORTCUTS & REG', 28, 130, 1, [150, 150, 165]);
  canvas.drawText('LOCAL DATA KEPT', 28, 146, 1, [34, 197, 94]);

  canvas.drawHLine(18, 264, 130, [40, 40, 50]);
  canvas.drawText('LUMIREAD TEAM', 18, 276, 1, [130, 130, 145]);
  canvas.drawText('FAREWELL', 18, 290, 1, [160, 160, 175]);

  return createBmpBuffer(164, 314, (x, y) => canvas.getPixel(x, y));
}

// Generate Installer Header (150 x 57)
function generateInstallerHeader() {
  const canvas = new CanvasBuffer(150, 57, [14, 14, 18]); // Top banner

  // Swiss Red Logo Block
  canvas.fillRect(10, 14, 20, 20, [225, 29, 72]);
  canvas.fillRect(17, 18, 6, 12, [255, 255, 255]);
  canvas.fillRect(14, 21, 12, 6, [255, 255, 255]);

  canvas.drawText('LUMI//READ', 36, 16, 2, [255, 255, 255]);
  canvas.drawText('INSTALLATION', 36, 34, 1, [160, 160, 175]);

  return createBmpBuffer(150, 57, (x, y) => canvas.getPixel(x, y));
}

// Write files
fs.writeFileSync(path.join(buildDir, 'installerSidebar.bmp'), generateInstallerSidebar());
fs.writeFileSync(path.join(buildDir, 'uninstallerSidebar.bmp'), generateUninstallerSidebar());
fs.writeFileSync(path.join(buildDir, 'installerHeader.bmp'), generateInstallerHeader());

console.log('Successfully generated custom Swiss-style installer bitmaps in build/ directory.');
