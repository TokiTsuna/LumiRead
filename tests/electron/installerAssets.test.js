import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import {
  HEADER_SIZE,
  PAPER_PALETTE,
  SIDEBAR_SIZE,
  generateInstallerHeader,
  generateInstallerSidebar,
  generateUninstallerSidebar,
  measureVectorText,
} from '../../build/generate-installer-assets.js';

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

test('安装器位图生成器输出 2x HiDPI M3E 纸白 BMP 并保持边缘与 MUI_BGCOLOR 一致', () => {
  const sidebar = generateInstallerSidebar('1.2.0');
  const uninstaller = generateUninstallerSidebar('1.2.0');
  const header = generateInstallerHeader('1.2.0');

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

  // Seamless #fdfbf7 border matching MUI_BGCOLOR "FDFBF7".
  assert.deepEqual(
    readBmpPixel(sidebar, SIDEBAR_SIZE.width, SIDEBAR_SIZE.height, SIDEBAR_SIZE.width - 1, 200),
    PAPER_PALETTE.bg,
  );
  assert.deepEqual(
    readBmpPixel(uninstaller, SIDEBAR_SIZE.width, SIDEBAR_SIZE.height, SIDEBAR_SIZE.width - 1, 200),
    PAPER_PALETTE.bg,
  );
  assert.deepEqual(
    readBmpPixel(header, HEADER_SIZE.width, HEADER_SIZE.height, 2, 2),
    PAPER_PALETTE.bg,
  );
});

test('矢量字体度量确保所有侧栏与顶栏文案严格不越界', () => {
  // Feature card inner text box: card width 280px, text starts at offset 60px -> 204px usable width.
  for (const title of ['MARKDOWN + EPUB', 'VAULT + ARCHIVES', 'M3E READING CRAFT']) {
    assert.ok(measureVectorText(title, 13, 0.13) < 204, `标题 ${title} 必须留在卡片安全区内`);
  }
  for (const sub of ['KATEX  MERMAID  PAGED', 'TXT  HTML  MHTML', '5 THEMES  TTS  NOTES']) {
    assert.ok(measureVectorText(sub, 9.5, 0.14) < 204, `副标题 ${sub} 必须留在卡片安全区内`);
  }
  assert.ok(88 + measureVectorText('LUMIREAD', 19, 0.14) < HEADER_SIZE.width - 20);
  assert.ok(88 + measureVectorText('V1.2.0  INSTALLER', 9.5, 0.16) + 24 < HEADER_SIZE.width - 16);
});

test('installer.nsh 与 package.json 配置 M3E MUI2 向导、自定义选项页及 7 种文档关联', () => {
  const nsh = readFileSync(join(process.cwd(), 'build', 'installer.nsh'), 'utf8');
  const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));

  for (const token of [
    'MUI_BGCOLOR "FDFBF7"',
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

  const winExts = pkg.build.win.fileAssociations.map(item => item.ext);
  const macExts = pkg.build.mac.fileAssociations.map(item => item.ext);
  for (const ext of ['md', 'markdown', 'epub', 'txt', 'html', 'htm', 'mhtml']) {
    assert.equal(winExts.includes(ext), true, `win.fileAssociations 缺少 ${ext}`);
    assert.equal(macExts.includes(ext), true, `mac.fileAssociations 缺少 ${ext}`);
  }
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
});
