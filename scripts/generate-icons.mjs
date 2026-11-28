import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { renderSagaIcon } from '../build/saga-icon.mjs';

const buildDir = path.resolve('build');
if (!fs.existsSync(buildDir)) {
  fs.mkdirSync(buildDir, { recursive: true });
}

const PNG_SIZE = 1024;
const ICO_SIZE = 256;
const FAVICON_SIZE = 64;

// PNG filter 0 uses one leading zero byte per RGBA scanline.
function renderRawRgba(size) {
  const pixels = renderSagaIcon(size);
  const rowBytes = size * 4;
  const scanlines = Buffer.alloc((rowBytes + 1) * size);
  for (let y = 0; y < size; y++) {
    const start = y * rowBytes;
    pixels.copy(scanlines, y * (rowBytes + 1) + 1, start, start + rowBytes);
  }
  return scanlines;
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

const faviconPath = path.join(buildDir, 'favicon.png');
const favicon = createPng(FAVICON_SIZE);
fs.writeFileSync(faviconPath, favicon);
console.log(`Created ${faviconPath} (${FAVICON_SIZE}x${FAVICON_SIZE}, ${favicon.length} bytes)`);
