import assert from 'node:assert/strict';
import test from 'node:test';
import { JSDOM } from 'jsdom';
import { parseDocument } from '@/services/engine/documentWorkerClient';

const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aJ1sAAAAASUVORK5CYII=';

test('SingleFile HTML 复用目录和搜索文本，只保留内嵌光栅图片', async () => {
  const source = `<!doctype html><title>Saved</title><article><h1 id="intro">Archive &amp; Notes</h1>
    <p>Readable text <a href="#intro">Intro</a></p><h2>Details</h2>
    <img src="data:image/png;base64,${PNG}" alt="offline">
    <img src="https://example.invalid/tracker.png" alt="remote">
    <img src="data:image/svg+xml;base64,PHN2Zy8+" alt="vector">
    <img src="data:image/png;base64,PHN2Zy8+" alt="mislabeled">
    <img src="relative.png" alt="missing">
    <style>p { background: url(https://example.invalid/a); }</style>
    <p style="background: url(https://example.invalid/a)">Last paragraph</p></article>`;
  const result = await parseDocument({ format: 'html', source });
  const fragment = JSDOM.fragment(result.html);
  assert.equal(result.toc[0]?.title, 'Archive & Notes');
  assert.equal(result.toc[0]?.children?.[0]?.title, 'Details');
  assert.equal(fragment.querySelector('a')?.getAttribute('href'), `#${result.toc[0]?.id}`);
  assert.match(result.searchText, /Readable text/);
  assert.match(result.plainText, /Last paragraph/);
  assert.equal(fragment.querySelectorAll('img[src]').length, 1);
  assert.equal(
    fragment.querySelector('img[src]')?.getAttribute('src'),
    `data:image/png;base64,${PNG}`,
  );
  assert.doesNotMatch(result.html, /example\.invalid|<style|style=/);
});

test('MHTML 按 Content-ID 选择 HTML 并以内嵌 CID 和 Content-Location 光栅图还原正文', async () => {
  const source = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/related;',
    ' boundary="archive"; start="<root>"',
    '',
    '--archive',
    'Content-Type: text/html',
    '',
    '<p>Alternate HTML</p>',
    '--archive',
    'Content-Type: image/png',
    'Content-Transfer-Encoding: base64',
    'Content-ID: <image@test>',
    'Content-Location: https://web.example/assets/pic.png',
    '',
    PNG,
    '--archive',
    'Content-Type: text/html; charset=utf-8',
    'Content-Transfer-Encoding: quoted-printable',
    'Content-ID: <root>',
    'Content-Location: https://web.example/docs/index.html',
    '',
    '<h1>caf=C3=A9</h1><img src=3D"cid:image%40test"><img src=3D"../assets/=',
    'pic.png"><img src=3D"https://example.invalid/missing.png">',
    '--archive--',
    '',
  ].join('\r\n');
  const result = await parseDocument({ format: 'html', source });
  const fragment = JSDOM.fragment(result.html);
  assert.equal(result.toc[0]?.title, 'café');
  assert.equal(fragment.querySelectorAll('img[src^="data:image/png"]').length, 2);
  assert.doesNotMatch(result.html, /Alternate HTML|example\.invalid|cid:/);
});

test('MHTML 解码预算覆盖非 HTML、非图片的 MIME 部分', async () => {
  const begin = 'MIME-Version: 1.0\nContent-Type: multipart/related; boundary=b\n\n';
  const binary = '--b\nContent-Type: application/octet-stream\n\n';
  const bulk = 'x'.repeat(64 * 1024 * 1024);
  const html = '--b\nContent-Type: text/html\n\n<p>Page</p>\n--b--';
  await assert.rejects(
    parseDocument({ format: 'html', source: `${begin}${binary}${bulk}x\n${html}` }),
    /64 MiB/,
  );
  await assert.rejects(
    parseDocument({
      format: 'html',
      source: `${begin}${binary}${bulk}\n${binary}${bulk}\n${html}`,
    }),
    /128 MiB/,
  );
});

test('HTML 和 MHTML 均拒绝超过 5 MiB 的内嵌光栅图', async () => {
  const raster = Buffer.alloc(5 * 1024 * 1024 + 1);
  Buffer.from(PNG, 'base64').copy(raster);
  const base64 = raster.toString('base64');
  const html = `<img src="data:image/png;base64,${base64}" alt="too large">`;
  const mhtml = [
    'MIME-Version: 1.0',
    'Content-Type: multipart/related; boundary=archive',
    '',
    '--archive',
    'Content-Type: text/html',
    '',
    '<img src="cid:oversize" alt="too large">',
    '--archive',
    'Content-Type: image/png',
    'Content-ID: <oversize>',
    'Content-Transfer-Encoding: base64',
    '',
    base64,
    '--archive--',
    '',
  ].join('\r\n');
  for (const source of [html, mhtml]) {
    const result = await parseDocument({ format: 'html', source });
    assert.equal(JSDOM.fragment(result.html).querySelector('img')?.getAttribute('src'), null);
  }
});
