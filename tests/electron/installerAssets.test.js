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

const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8'));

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

  const winExts = pkg.build.win.fileAssociations.map(item => item.ext);
  const macExts = pkg.build.mac.fileAssociations.map(item => item.ext);
  for (const ext of ['md', 'markdown', 'epub', 'txt', 'html', 'htm', 'mhtml']) {
    assert.equal(winExts.includes(ext), true, `win.fileAssociations 缺少 ${ext}`);
    assert.equal(macExts.includes(ext), true, `mac.fileAssociations 缺少 ${ext}`);
  }
  assert.equal(pkg.build.nsis.createDesktopShortcut, true);
});
