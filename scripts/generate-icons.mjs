import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const buildDir = path.resolve('build');
if (!fs.existsSync(buildDir)) {
  fs.mkdirSync(buildDir, { recursive: true });
}

// Generate an elegant 256x256 Swiss Design Icon (RGBA Buffer)
const width = 256;
const height = 256;
const rawBuffer = Buffer.alloc((width * 4 + 1) * height);

for (let y = 0; y < height; y++) {
  const rowOffset = y * (width * 4 + 1);
  rawBuffer[rowOffset] = 0; // PNG filter type None

  for (let x = 0; x < width; x++) {
    const pixelOffset = rowOffset + 1 + x * 4;

    // Swiss Rounded Card Background
    const cornerRadius = 36;
    const dx = Math.max(0, Math.max(cornerRadius - x, x - (width - 1 - cornerRadius)));
    const dy = Math.max(0, Math.max(cornerRadius - y, y - (height - 1 - cornerRadius)));
    const isOutsideCorner = dx * dx + dy * dy > cornerRadius * cornerRadius;

    if (isOutsideCorner) {
      // Transparent outside rounded corner
      rawBuffer[pixelOffset] = 0;
      rawBuffer[pixelOffset + 1] = 0;
      rawBuffer[pixelOffset + 2] = 0;
      rawBuffer[pixelOffset + 3] = 0;
      continue;
    }

    // Border (Matte Dark)
    const isBorder =
      x <= 3 || x >= width - 4 || y <= 3 || y >= height - 4;

    if (isBorder) {
      rawBuffer[pixelOffset] = 39;     // #27272a
      rawBuffer[pixelOffset + 1] = 39;
      rawBuffer[pixelOffset + 2] = 42;
      rawBuffer[pixelOffset + 3] = 255;
      continue;
    }

    // Background: Dark Slate (#09090B)
    let r = 9;
    let g = 9;
    let b = 11;
    let a = 255;

    // Draw Book Icon + Swiss Red Bookmark
    // Book left page: x in [48..124], y in [52..204]
    // Book right page: x in [132..208], y in [52..204]
    const inLeftPage = x >= 52 && x <= 122 && y >= 56 && y <= 200;
    const inRightPage = x >= 134 && x <= 204 && y >= 56 && y <= 200;
    const inSpine = x >= 123 && x <= 133 && y >= 56 && y <= 200;

    // Swiss Red Flag / Accent Bookmark: x in [150..186], y in [36..110]
    const inBookmark =
      x >= 152 &&
      x <= 186 &&
      y >= 36 &&
      (y <= 92 || (y <= 112 && Math.abs(x - 169) > y - 92));

    if (inBookmark) {
      // Swiss Red (#E11D48)
      r = 225;
      g = 29;
      b = 72;
    } else if (inLeftPage || inRightPage) {
      // Off-white paper (#F4F4F5)
      r = 244;
      g = 244;
      b = 245;

      // Text lines on left page
      if (inLeftPage) {
        if (
          (y >= 80 && y <= 84 && x >= 64 && x <= 110) ||
          (y >= 100 && y <= 104 && x >= 64 && x <= 110) ||
          (y >= 120 && y <= 124 && x >= 64 && x <= 110) ||
          (y >= 140 && y <= 144 && x >= 64 && x <= 110) ||
          (y >= 160 && y <= 164 && x >= 64 && x <= 95)
        ) {
          r = 161;
          g = 161;
          b = 170; // #A1A1AA text lines
        }
      }

      // Text lines on right page
      if (inRightPage) {
        if (
          (y >= 120 && y <= 124 && x >= 146 && x <= 192) ||
          (y >= 140 && y <= 144 && x >= 146 && x <= 192) ||
          (y >= 160 && y <= 164 && x >= 146 && x <= 175)
        ) {
          r = 161;
          g = 161;
          b = 170;
        }
      }
    } else if (inSpine) {
      // Book spine shadow (#3F3F46)
      r = 63;
      g = 63;
      b = 70;
    }

    rawBuffer[pixelOffset] = r;
    rawBuffer[pixelOffset + 1] = g;
    rawBuffer[pixelOffset + 2] = b;
    rawBuffer[pixelOffset + 3] = a;
  }
}

// CRC32 implementation for PNG chunks
function createCrcTable() {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      if (c & 1) c = 0xedb88320 ^ (c >>> 1);
      else c = c >>> 1;
    }
    table[n] = c;
  }
  return table;
}

const crcTable = createCrcTable();
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const typeBuf = Buffer.from(type);
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);

  const crcPayload = Buffer.concat([typeBuf, data]);
  const crcVal = crc32(crcPayload);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crcVal, 0);

  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

// 1. Build PNG file
const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

// IHDR chunk
const ihdrData = Buffer.alloc(13);
ihdrData.writeUInt32BE(width, 0);
ihdrData.writeUInt32BE(height, 4);
ihdrData[8] = 8; // 8 bit depth
ihdrData[9] = 6; // RGBA color type
ihdrData[10] = 0; // deflate
ihdrData[11] = 0; // filter
ihdrData[12] = 0; // interlace
const ihdrChunk = makeChunk('IHDR', ihdrData);

// IDAT chunk
const compressedData = zlib.deflateSync(rawBuffer);
const idatChunk = makeChunk('IDAT', compressedData);

// IEND chunk
const iendChunk = makeChunk('IEND', Buffer.alloc(0));

const pngBuffer = Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
const pngPath = path.join(buildDir, 'icon.png');
fs.writeFileSync(pngPath, pngBuffer);
console.log(`Created ${pngPath} (${pngBuffer.length} bytes)`);

// 2. Build Windows .ico containing the PNG
const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // Reserved
icoHeader.writeUInt16LE(1, 2); // Type 1 = ICO
icoHeader.writeUInt16LE(1, 4); // 1 Image

const icoDirEntry = Buffer.alloc(16);
icoDirEntry.writeUInt8(0, 0); // Width 256 = 0
icoDirEntry.writeUInt8(0, 1); // Height 256 = 0
icoDirEntry.writeUInt8(0, 2); // Color count
icoDirEntry.writeUInt8(0, 3); // Reserved
icoDirEntry.writeUInt16LE(1, 4); // Color planes
icoDirEntry.writeUInt16LE(32, 6); // Bits per pixel
icoDirEntry.writeUInt32LE(pngBuffer.length, 8); // Size of image data
icoDirEntry.writeUInt32LE(22, 12); // Offset of image data (6 + 16 = 22)

const icoBuffer = Buffer.concat([icoHeader, icoDirEntry, pngBuffer]);
const icoPath = path.join(buildDir, 'icon.ico');
fs.writeFileSync(icoPath, icoBuffer);
console.log(`Created ${icoPath} (${icoBuffer.length} bytes)`);
