import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import { getReaderLightboxImage, MediaLightboxModal } from '@/components/MediaLightboxModal';
import { createDomHarness } from '../helpers/jsdomHarness';

test('正文灯箱只接受足够大的本地图片，跳过远程占位、链接图片和装饰图标', async () => {
  const dom = await createDomHarness();
  try {
    const content = dom.document.createElement('article');
    content.innerHTML = `
      <img id="asset" src="lumiread-asset://md/session/diagram.png" alt="说明">
      <img id="blob" src="blob:null/test">
      <img id="data" src="data:image/png;base64,abc">
      <img id="remote" src="https://example.com/diagram.png">
      <img id="relative" src="/diagram.png">
      <img id="blocked" src="data:image/png;base64,abc" data-lumi-blocked-remote>
      <a href="#target"><img id="linked" src="blob:null/test"></a>
      <img id="icon" src="blob:null/test">`;
    for (const image of content.querySelectorAll('img')) {
      image.getBoundingClientRect = () =>
        new dom.window.DOMRect(0, 0, image.id === 'icon' ? 31 : 64, 64);
    }
    assert.deepEqual(getReaderLightboxImage(content.querySelector('#asset'), content), {
      kind: 'image',
      src: 'lumiread-asset://md/session/diagram.png',
      alt: '说明',
    });
    for (const id of ['blob', 'data'])
      assert.ok(getReaderLightboxImage(content.querySelector(`#${id}`), content));
    for (const id of ['remote', 'relative', 'blocked', 'linked', 'icon']) {
      assert.equal(getReaderLightboxImage(content.querySelector(`#${id}`), content), null, id);
    }
  } finally {
    await dom.close();
  }
});

test('图片灯箱拒绝不允许的 URL，支持放大、90° 旋转、1:1 和 Escape', async () => {
  const dom = await createDomHarness();
  let closes = 0;
  const render = (src: string) =>
    dom.render(
      createElement(MediaLightboxModal, {
        isOpen: true,
        onClose: () => {
          closes++;
        },
        media: { kind: 'image', src, alt: '插图' },
      }),
    );
  try {
    await render('https://example.com/illustration.png');
    assert.equal(dom.document.querySelector('[data-modal="media-lightbox"]'), null);
    await render('blob:null/illustration');
    const dialog = dom.document.querySelector('[data-modal="media-lightbox"] [role="dialog"]');
    assert.ok(dialog);
    const image = dialog.querySelector('img');
    assert.equal(image?.alt, '插图');
    const click = (name: string) =>
      dom.run(() => {
        const button = dialog.querySelector<HTMLButtonElement>(`[aria-label="${name}"]`);
        assert.ok(button);
        button.click();
      });
    await click('放大');
    assert.match(image?.parentElement?.style.transform ?? '', /scale\(1.25\)/);
    await click('顺时针旋转 90°');
    assert.match(image?.parentElement?.style.transform ?? '', /rotate\(90deg\)/);
    await click('原始尺寸 1:1');
    assert.match(image?.parentElement?.style.transform ?? '', /scale\(1\)/);
    await click('适应屏幕');
    await dom.run(() =>
      dom.window.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', cancelable: true }),
      ),
    );
    assert.equal(closes, 1);
  } finally {
    await dom.close();
  }
});
