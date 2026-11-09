import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

const buildDir = path.resolve('build');
if (!fs.existsSync(buildDir)) {
  fs.mkdirSync(buildDir, { recursive: true });
}

// All drawing geometry below is expressed in a 256-unit design space.
// Rendering at any output size scales every coordinate and line width by `scale`,
// so the 1024x1024 macOS icon keeps the exact proportions of the 256x256 design.
const DESIGN_SIZE = 256;
const PNG_SIZE = 1024;
const ICO_SIZE = 256;

function iconPixelColor(designX, designY) {
  // Swiss Rounded Card Background (corner radius 36 design units)
  const cornerRadius = 36;
  const cornerCenter = cornerRadius + 0.5; // 36.5: pixel centers at 36 map onto the circle center
  const dx = Math.max(0, cornerCenter - designX, designX - (DESIGN_SIZE - cornerCenter));
  const dy = Math.max(0, cornerCenter - designY, designY - (DESIGN_SIZE - cornerCenter));
  const isOutsideCorner = dx * dx + dy * dy > cornerRadius * cornerRadius;

  if (isOutsideCorner) {
    return [0, 0, 0, 0]; // Transparent outside rounded corner
  }

  // Border (Matte Dark), 4 design units wide
  const isBorder =
    designX < 4 || designX >= DESIGN_SIZE - 4 || designY < 4 || designY >= DESIGN_SIZE - 4;

  if (isBorder) {
    return [39, 39, 42, 255]; // #27272a
  }

  // Background: Dark Slate (#09090B)
  let color = [9, 9, 11, 255];

  // Draw Book Icon + Swiss Red Bookmark
  // Book left page: design x [52..123), y [56..201)
  // Book right page: design x [134..205), y [56..201)
  const inLeftPage = designX >= 52 && designX < 123 && designY >= 56 && designY < 201;
  const inRightPage = designX >= 134 && designX < 205 && designY >= 56 && designY < 201;
  const inSpine = designX >= 123 && designX < 134 && designY >= 56 && designY < 201;

  // Swiss Red Flag / Accent Bookmark: design x [152..187), y [36..113)
  const inBookmark =
    designX >= 152 &&
    designX < 187 &&
    designY >= 36 &&
    (designY < 93 || (designY < 113 && Math.abs(designX - 169.5) > designY - 92.5));

  if (inBookmark) {
    color = [225, 29, 72, 255]; // Swiss Red (#E11D48)
  } else if (inLeftPage || inRightPage) {
    // Off-white paper (#F4F4F5)
    color = [244, 244, 245, 255];

    // Text lines (5 design units tall) on the left page
    if (inLeftPage) {
      if (
        (designY >= 80 && designY < 85 && designX >= 64 && designX < 111) ||
        (designY >= 100 && designY < 105 && designX >= 64 && designX < 111) ||
        (designY >= 120 && designY < 125 && designX >= 64 && designX < 111) ||
        (designY >= 140 && designY < 145 && designX >= 64 && designX < 111) ||
        (designY >= 160 && designY < 165 && designX >= 64 && designX < 96)
      ) {
        color = [161, 161, 170, 255]; // #A1A1AA text lines
      }
    }

    // Text lines on the right page
    if (inRightPage) {
      if (
        (designY >= 120 && designY < 125 && designX >= 146 && designX < 193) ||
        (designY >= 140 && designY < 145 && designX >= 146 && designX < 193) ||
        (designY >= 160 && designY < 165 && designX >= 146 && designX < 176)
      ) {
        color = [161, 161, 170, 255];
      }
    }
  } else if (inSpine) {
    color = [63, 63, 70, 255]; // Book spine shadow (#3F3F46)
  }

  return color;
}

// Render the icon at an arbitrary output size as raw RGBA scanlines (PNG filter 0).
// Sampling each output pixel center in design space is nearest-neighbour scaling:
// identical proportions at 256, crisp 4x edges at 1024, no image library required.
function renderRawRgba(size) {
  const scale = size / DESIGN_SIZE;
  const rowLength = size * 4 + 1;
  const rawBuffer = Buffer.alloc(rowLength * size);

  for (let y = 0; y < size; y++) {
    const rowOffset = y * rowLength;
    rawBuffer[rowOffset] = 0; // PNG filter type None

    for (let x = 0; x < size; x++) {
      const pixelOffset = rowOffset + 1 + x * 4;
      const [r, g, b, a] = iconPixelColor((x + 0.5) / scale, (y + 0.5) / scale);
      rawBuffer[pixelOffset] = r;
      rawBuffer[pixelOffset + 1] = g;
      rawBuffer[pixelOffset + 2] = b;
      rawBuffer[pixelOffset + 3] = a;
    }
  }

  return rawBuffer;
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

function createPng(size) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

  // IHDR chunk
  const ihdrData = Buffer.alloc(13);
  ihdrData.writeUInt32BE(size, 0);
  ihdrData.writeUInt32BE(size, 4);
  ihdrData[8] = 8; // 8 bit depth
  ihdrData[9] = 6; // RGBA color type
  ihdrData[10] = 0; // deflate
  ihdrData[11] = 0; // filter
  ihdrData[12] = 0; // interlace
  const ihdrChunk = makeChunk('IHDR', ihdrData);

  // IDAT chunk
  const compressedData = zlib.deflateSync(renderRawRgba(size));
  const idatChunk = makeChunk('IDAT', compressedData);

  // IEND chunk
  const iendChunk = makeChunk('IEND', Buffer.alloc(0));

  return Buffer.concat([signature, ihdrChunk, idatChunk, iendChunk]);
}

// 1. Build the 1024x1024 PNG used by electron-builder (macOS .icns requires >=512)
const pngBuffer = createPng(PNG_SIZE);
const pngPath = path.join(buildDir, 'icon.png');
fs.writeFileSync(pngPath, pngBuffer);
console.log(`Created ${pngPath} (${PNG_SIZE}x${PNG_SIZE}, ${pngBuffer.length} bytes)`);

// 2. Build Windows .ico from a true 256x256 render (directory entry must match the image)
const icoPngBuffer = createPng(ICO_SIZE);

const icoHeader = Buffer.alloc(6);
icoHeader.writeUInt16LE(0, 0); // Reserved
icoHeader.writeUInt16LE(1, 2); // Type 1 = ICO
icoHeader.writeUInt16LE(1, 4); // 1 Image

const icoDirEntry = Buffer.alloc(16);
const icoDimensionByte = ICO_SIZE >= 256 ? 0 : ICO_SIZE; // ICO encodes 256 as 0
icoDirEntry.writeUInt8(icoDimensionByte, 0); // Width
icoDirEntry.writeUInt8(icoDimensionByte, 1); // Height
icoDirEntry.writeUInt8(0, 2); // Color count
icoDirEntry.writeUInt8(0, 3); // Reserved
icoDirEntry.writeUInt16LE(1, 4); // Color planes
icoDirEntry.writeUInt16LE(32, 6); // Bits per pixel
icoDirEntry.writeUInt32LE(icoPngBuffer.length, 8); // Size of image data
icoDirEntry.writeUInt32LE(22, 12); // Offset of image data (6 + 16 = 22)

const icoBuffer = Buffer.concat([icoHeader, icoDirEntry, icoPngBuffer]);
const icoPath = path.join(buildDir, 'icon.ico');
fs.writeFileSync(icoPath, icoBuffer);
console.log(`Created ${icoPath} (${ICO_SIZE}x${ICO_SIZE}, ${icoBuffer.length} bytes)`);
