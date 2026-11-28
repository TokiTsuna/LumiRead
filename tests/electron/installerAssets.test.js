import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { inflateSync } from 'node:zlib';
import { FILE_ICON_SPECS, renderFileIcon } from '../../build/file-icons.mjs';
import {
  HEADER_SIZE,
  PAPER_PALETTE,
  SIDEBAR_SIZE,
  generateInstallerHeader,
  generateInstallerSidebar,
  generateUninstallerSidebar,
  measureVectorText,
} from '../../build/generate-installer-assets.js';
import { renderSagaIcon } from '../../build/saga-icon.mjs';

const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));
const ICO_SIZES = [16, 24, 32, 48, 64, 128, 256];
const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

function readPngRgba(png, size) {
  assert.deepEqual(png.subarray(0, 8), PNG_SIGNATURE);
  assert.equal(png.toString('ascii', 12, 16), 'IHDR');
  assert.equal(png.readUInt32BE(16), size);
  assert.equal(png.readUInt32BE(20), size);
  assert.deepEqual([...png.subarray(24, 29)], [8, 6, 0, 0, 0]);
  assert.equal(png.toString('ascii', 37, 41), 'IDAT');
  const imageEnd = 41 + png.readUInt32BE(33);
  assert.equal(png.toString('ascii', imageEnd + 8, imageEnd + 12), 'IEND');
  const scanlines = inflateSync(png.subarray(41, imageEnd));
  const rowBytes = size * 4;
  const pixels = Buffer.alloc(size * rowBytes);
  assert.equal(scanlines.length, size * (rowBytes + 1));
  for (let row = 0; row < size; row++) {
    const start = row * (rowBytes + 1);
    assert.equal(scanlines[start], 0);
    scanlines.copy(pixels, row * rowBytes, start + 1, start + 1 + rowBytes);
  }
  return pixels;
}

function readIcoFrames(ico) {
  assert.equal(ico.readUInt16LE(0), 0);
  assert.equal(ico.readUInt16LE(2), 1);
  assert.equal(ico.readUInt16LE(4), ICO_SIZES.length);
  let nextOffset = 6 + ICO_SIZES.length * 16;
  const frames = new Map();
  for (const [index, size] of ICO_SIZES.entries()) {
    const entry = 6 + index * 16;
    const dimension = size === 256 ? 0 : size;
    assert.deepEqual(
      [...ico.subarray(entry, entry + 8)],
      [dimension, dimension, 0, 0, 1, 0, 32, 0],
    );
    const length = ico.readUInt32LE(entry + 8);
    const offset = ico.readUInt32LE(entry + 12);
    assert.equal(offset, nextOffset);
    nextOffset += length;
    assert.ok(nextOffset <= ico.length);
    frames.set(size, readPngRgba(ico.subarray(offset, nextOffset), size));
  }
  assert.equal(nextOffset, ico.length);
  return frames;
}

function sampleColor(pixels, size, x, y) {
  const offset = (Math.floor((y * size) / 1024) * size + Math.floor((x * size) / 1024)) * 4;
  return [...pixels.subarray(offset, offset + 4)];
}

function readBmpHeader(buffer) {
  assert.equal(buffer.subarray(0, 2).toString('ascii'), 'BM');
  return {
    fileSize: buffer.readUInt32LE(2),
    offset: buffer.readUInt32LE(10),
    width: buffer.readInt32LE(18),
    height: buffer.readInt32LE(22),
    bpp: buffer.readUInt16LE(28),
  };
}

function readBmpPixel(buffer, width, height, x, y) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const rowFromBottom = height - 1 - y;
  const idx = 54 + rowFromBottom * rowSize + x * 3;
  return [buffer[idx + 2], buffer[idx + 1], buffer[idx]];
}

test('网页 favicon、桌面 PNG 与 Windows ICO 均使用 Saga 双斜线图标', () => {
  const html = readFileSync('index.html', 'utf8');
  assert.match(html, /<link\s+rel="icon"\s+type="image\/png"\s+href="\/build\/favicon\.png"/);

  const frames = readIcoFrames(readFileSync('build/icon.ico'));
  for (const [size, pixels] of frames) {
    assert.ok(pixels.equals(renderSagaIcon(size)), `Saga ICO ${size}px`);
  }
  for (const [size, pixels] of [
    [64, readPngRgba(readFileSync('build/favicon.png'), 64)],
    [1024, readPngRgba(readFileSync('build/icon.png'), 1024)],
    [256, frames.get(256)],
  ]) {
    const color = (x, y) => sampleColor(pixels, size, x, y);
    assert.deepEqual(color(0, 0), [0, 0, 0, 0]);
    assert.deepEqual(color(512, 140), [50, 33, 43, 255]);
    assert.deepEqual(color(425, 460), [255, 240, 220, 255]);
    assert.deepEqual(color(631, 529), [244, 161, 179, 255]);
  }
});

function countLabelPixels(pixels, size) {
  let count = 0;
  for (let y = Math.ceil(size * 0.755); y < size * 0.835; y++) {
    for (let x = Math.ceil(size / 3); x < (size * 2) / 3; x++) {
      const offset = (y * size + x) * 4;
      if (pixels[offset + 1] >= 190 && pixels[offset + 2] >= 178) count++;
    }
  }
  return count;
}

function luminance([red, green, blue]) {
  const linear = channel => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(red) + 0.7152 * linear(green) + 0.0722 * linear(blue);
}

test('五种文档图标的 PNG 和 ICO 各帧与渲染结果一致，保留 Saga 印记和格式配色', () => {
  const colors = {
    md: [
      [232, 130, 156, 255],
      [157, 51, 84, 255],
    ],
    epub: [
      [78, 168, 133, 255],
      [31, 107, 82, 255],
    ],
    txt: [
      [166, 155, 144, 255],
      [87, 80, 74, 255],
    ],
    html: [
      [229, 133, 85, 255],
      [184, 74, 30, 255],
    ],
    mhtml: [
      [111, 143, 209, 255],
      [55, 82, 138, 255],
    ],
  };
  assert.deepEqual(Object.keys(FILE_ICON_SPECS).sort(), Object.keys(colors).sort());
  for (const [type, [accent, capsule]] of Object.entries(colors)) {
    const frames = readIcoFrames(readFileSync(`build/file-icons/${type}.ico`));
    frames.set(1024, readPngRgba(readFileSync(`build/file-icons/${type}.png`), 1024));
    for (const [size, pixels] of frames) {
      assert.ok(pixels.equals(renderFileIcon(type, size)), `${type} ${size}px`);
      assert.deepEqual(sampleColor(pixels, size, 0, 0), [0, 0, 0, 0]);
      const labelPixels = countLabelPixels(pixels, size);
      if (size <= 24) {
        assert.deepEqual(sampleColor(pixels, size, 512, 800), capsule);
        assert.equal(labelPixels, 0, `${type} ${size}px`);
      } else {
        assert.ok(labelPixels > 0, `${type} ${size}px`);
      }
    }
    const pixels = frames.get(1024);
    const color = (x, y) => sampleColor(pixels, 1024, x, y);
    assert.deepEqual(color(440, 125), [252, 250, 246, 255]);
    assert.deepEqual(color(440, 915), [245, 239, 228, 255]);
    assert.deepEqual(color(438, 427), [50, 33, 43, 255]);
    assert.deepEqual(color(605, 478), accent);
    assert.deepEqual(color(512, 738), capsule);
    const labelBackground = type === 'html' ? color(340, 752) : capsule;
    if (type === 'html') {
      assert.deepEqual(color(340, 760), [255, 253, 249, 255]);
      assert.deepEqual(labelBackground, [174, 69, 28, 255]);
    }
    const contrast = (luminance([255, 253, 249]) + 0.05) / (luminance(labelBackground) + 0.05);
    assert.ok(contrast >= 5.4, `${type} label contrast: ${contrast}`);
    if (type === 'epub') {
      assert.deepEqual(color(205, 480), capsule);
      assert.deepEqual(color(713, 112), capsule);
      assert.equal(color(814, 112)[3], 255);
    } else {
      assert.deepEqual(color(205, 480), color(790, 480));
      assert.deepEqual(color(697, 112), [239, 229, 216, 255]);
      assert.equal(color(814, 112)[3], 0);
    }
  }
});

test('安装器位图与当前版本生成结果一致，保留 2x HiDPI BMP 与 MUI 纸白边缘', () => {
  const sidebar = generateInstallerSidebar();
  const uninstaller = generateUninstallerSidebar();
  const header = generateInstallerHeader();

  const sidebarMeta = readBmpHeader(sidebar);
  assert.equal(sidebarMeta.width, SIDEBAR_SIZE.width);
  assert.equal(sidebarMeta.height, SIDEBAR_SIZE.height);
  assert.equal(sidebarMeta.bpp, 24);
  assert.equal(sidebarMeta.fileSize, sidebar.length);

  const uninstallerMeta = readBmpHeader(uninstaller);
  assert.equal(uninstallerMeta.width, SIDEBAR_SIZE.width);
  assert.equal(uninstallerMeta.height, SIDEBAR_SIZE.height);
  assert.equal(uninstallerMeta.bpp, 24);
  assert.equal(uninstallerMeta.fileSize, uninstaller.length);

  const headerMeta = readBmpHeader(header);
  assert.equal(headerMeta.width, HEADER_SIZE.width);
  assert.equal(headerMeta.height, HEADER_SIZE.height);
  assert.equal(headerMeta.bpp, 24);
  assert.equal(headerMeta.fileSize, header.length);

  for (const [file, generated, { width, height }] of [
    ['installerSidebar.bmp', sidebar, SIDEBAR_SIZE],
    ['uninstallerSidebar.bmp', uninstaller, SIDEBAR_SIZE],
    ['installerHeader.bmp', header, HEADER_SIZE],
  ]) {
    assert.ok(readFileSync(join(process.cwd(), 'build', file)).equals(generated), file);
    for (let y = 0; y < height; y++) {
      assert.deepEqual(readBmpPixel(generated, width, height, width - 1, y), PAPER_PALETTE.bg);
    }
  }
  assert.deepEqual(
    readBmpPixel(header, HEADER_SIZE.width, HEADER_SIZE.height, 2, 2),
    PAPER_PALETTE.bg,
  );
  assert.ok(!sidebar.equals(uninstaller));
  for (const bitmap of [sidebar, uninstaller]) {
    assert.deepEqual(
      readBmpPixel(bitmap, SIDEBAR_SIZE.width, SIDEBAR_SIZE.height, 153, 244),
      [255, 240, 220],
    );
    assert.deepEqual(
      readBmpPixel(bitmap, SIDEBAR_SIZE.width, SIDEBAR_SIZE.height, 178, 252),
      [244, 161, 179],
    );
  }
  assert.deepEqual(
    readBmpPixel(header, HEADER_SIZE.width, HEADER_SIZE.height, 51, 53),
    [255, 240, 220],
  );
});

test('矢量字体度量确保所有侧栏与顶栏文案严格不越界', () => {
  const codename = pkg.codename.toUpperCase();
  assert.ok(28 + measureVectorText(codename, 52, 0.13) < SIDEBAR_SIZE.width - 28);
  assert.ok(96 + measureVectorText('LUMIREAD', 23, 0.13) < HEADER_SIZE.width - 28);
  assert.ok(
    96 + measureVectorText(`${codename}  ·  V${pkg.version}`, 12, 0.14) < HEADER_SIZE.width - 28,
  );
});

test('installer.nsh 与 package.json 配置 M3E MUI2 向导、自定义选项页及 7 种文档关联', () => {
  const nsh = readFileSync(join(process.cwd(), 'build', 'installer.nsh'), 'utf8');

  for (const token of [
    'MUI_BGCOLOR "FDFBF7"',
    `LUMIREAD_CODENAME "${pkg.codename}"`,
    'AspectFitHeight',
    'customWelcomePage',
    'customPageAfterChangeDir',
    'customFinishPage',
    'customUnWelcomePage',
    'nsDialogs::Create',
  ]) {
    assert.equal(nsh.includes(token), true, `installer.nsh 必须包含 ${token}`);
  }

  for (const ext of ['.md', '.markdown', '.epub', '.txt', '.html', '.htm', '.mhtml']) {
    assert.equal(
      nsh.includes(`lumiRegisterContextMenu "${ext}"`),
      true,
      `缺少安装期右键菜单 ${ext}`,
    );
    assert.equal(
      nsh.includes(`lumiUnregisterContextMenu "${ext}"`),
      true,
      `缺少卸载期右键菜单清理 ${ext}`,
    );
  }

  assert.ok(nsh.includes(String.raw`"Icon" "$INSTDIR\LumiRead.exe,0"`));
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
});

test('Windows 与 macOS 的七个关联扩展名均指向对应格式的图标资产', () => {
  const families = {
    md: 'md',
    markdown: 'md',
    epub: 'epub',
    txt: 'txt',
    html: 'html',
    htm: 'html',
    mhtml: 'mhtml',
  };
  for (const [platform, format] of [
    ['win', 'ico'],
    ['mac', 'png'],
  ]) {
    const associations = pkg.build[platform].fileAssociations;
    assert.deepEqual(associations.map(item => item.ext).sort(), Object.keys(families).sort());
    for (const { ext, icon } of associations) {
      assert.equal(icon, `build/file-icons/${families[ext]}.${format}`, `${platform} ${ext}`);
      assert.ok(readFileSync(icon).length > 0, icon);
    }
  }
});
