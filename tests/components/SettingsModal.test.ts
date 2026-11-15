import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { SettingsModal } from '@/components/SettingsModal';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { DEFAULT_SETTINGS, StorageService } from '@/services/storage';
import { THEME_CONFIGS } from '@/types/reader';
import { createAppHarness } from '../helpers/appHarness';
import { createDomHarness } from '../helpers/jsdomHarness';
import { installTestClock } from '../helpers/async';
import { serializedWriteQueue } from '@/utils/writeQueue';

function buttonWithText(root: HTMLElement, text: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find(button =>
    button.textContent?.includes(text),
  );
  assert.ok(button, `缺少按钮：${text}`);
  return button;
}

function sliderWithLabel(root: HTMLElement, label: string): HTMLInputElement {
  const element = Array.from(root.querySelectorAll('label')).find(
    item => item.textContent === label,
  );
  assert.ok(element);
  const input = root.ownerDocument.getElementById(element.htmlFor);
  assert.ok(input instanceof root.ownerDocument.defaultView!.HTMLInputElement);
  return input;
}

test('SettingsModal 真实 UIProvider 支持全部 Tab、滑块修改、主题和 Mermaid 开关以及恢复默认', async t => {
  const clock = installTestClock(t);
  const app = await createAppHarness();
  try {
    await StorageService.saveSettings({ ...DEFAULT_SETTINGS, fontSize: 24, lineHeight: 1.7 });
    await app.render(React.createElement(SettingsModal));
    await app.run(() => app.ui.setIsSettingsOpen(true));
    assert.ok(app.container.querySelector('[role="dialog"]'));
    const tab = (text: string) => buttonWithText(app.container, text);
    assert.equal(tab('排版与版式').getAttribute('aria-pressed'), 'true');
    assert.equal(sliderWithLabel(app.container, '正文字号大小').value, '24');
    await app.run(() =>
      app.container.querySelector<HTMLButtonElement>('[aria-label="增大正文字号大小"]')!.click(),
    );
    assert.equal(app.ui.settings.fontSize, 25);
    assert.equal(
      sliderWithLabel(app.container, '正文字号大小').getAttribute('aria-valuetext'),
      '25 px',
    );
    assert.equal(
      app.container.querySelector<HTMLElement>('[data-settings-preview="paragraph"]')?.style
        .fontSize,
      '25px',
    );
    await app.run(() =>
      app.container
        .querySelector<HTMLButtonElement>('[aria-label="增大行间距 (Line Height)"]')!
        .click(),
    );
    assert.equal(app.ui.settings.lineHeight, 1.75, '小数步长应精确更新');

    const input = sliderWithLabel(app.container, '正文字号大小');
    const nativeValue = Object.getOwnPropertyDescriptor(
      app.window.HTMLInputElement.prototype,
      'value',
    )?.set;
    assert.ok(nativeValue);
    await app.run(() => {
      nativeValue.call(input, '30');
      input.dispatchEvent(new app.window.Event('input', { bubbles: true }));
      input.dispatchEvent(new app.window.Event('change', { bubbles: true }));
    });
    assert.equal(app.ui.settings.fontSize, 30, 'range 事件必须接线到 updateSettings');

    await app.run(() => tab('外观与主题').click());
    assert.equal(tab('外观与主题').getAttribute('aria-pressed'), 'true');
    assert.equal(tab('排版与版式').getAttribute('aria-pressed'), 'false');
    assert.equal(app.container.querySelector('input[type="range"]'), null);
    const dark = THEME_CONFIGS.find(theme => theme.id === 'dark');
    assert.ok(dark);
    await app.run(() => buttonWithText(app.container, dark.name).click());
    assert.equal(app.ui.settings.theme, 'dark');
    const mermaidSwitch = app.container.querySelector<HTMLButtonElement>('[role="switch"]');
    assert.ok(mermaidSwitch);
    await app.run(() => mermaidSwitch.click());
    assert.equal(app.ui.settings.enableMermaid, !DEFAULT_SETTINGS.enableMermaid);
    assert.equal(
      mermaidSwitch.getAttribute('aria-checked'),
      String(!DEFAULT_SETTINGS.enableMermaid),
    );

    await app.run(() => tab('语音与朗读').click());
    assert.equal(tab('语音与朗读').getAttribute('aria-pressed'), 'true');
    assert.equal(app.container.querySelector('[data-settings-preview="body"]'), null);
    assert.equal(
      sliderWithLabel(app.container, '朗读语速 (Playback Rate)').value,
      String(DEFAULT_SETTINGS.ttsRate),
    );
    await app.run(() =>
      app.container
        .querySelector<HTMLButtonElement>('[aria-label="增大朗读语速 (Playback Rate)"]')!
        .click(),
    );
    assert.equal(app.ui.settings.ttsRate, 1.1);
    await app.run(() => tab('快捷键指南').click());
    assert.equal(tab('快捷键指南').getAttribute('aria-pressed'), 'true');
    assert.match(app.container.textContent ?? '', /全局键盘快捷键/);
    assert.ok(app.container.querySelector('kbd'));
    assert.equal(app.container.querySelector('input[type="range"]'), null);

    await app.run(() => buttonWithText(app.container, '恢复默认设置').click());
    assert.deepEqual(app.ui.settings, DEFAULT_SETTINGS);
    assert.match(app.container.textContent ?? '', /已恢复默认/);
    await app.run(() => clock.advance(1999));
    assert.match(app.container.textContent ?? '', /已恢复默认/);
    await app.run(() => clock.advance(1));
    assert.doesNotMatch(app.container.textContent ?? '', /已恢复默认/);
    await app.run(() => tab('排版与版式').click());
    assert.equal(
      sliderWithLabel(app.container, '正文字号大小').value,
      String(DEFAULT_SETTINGS.fontSize),
    );
    await serializedWriteQueue.flush();
    assert.deepEqual(await StorageService.getSettings(), DEFAULT_SETTINGS);
    await app.run(() => buttonWithText(app.container, '完成').click());
    assert.equal(app.ui.isSettingsOpen, false);
    await app.run(() => clock.advance(200));
    assert.equal(app.container.querySelector('[role="dialog"]'), null);
  } finally {
    await app.close();
  }
});

test('SettingSlider 原生挂载关联 label、按步长增减、上下限夹取与数值播报', async () => {
  const dom = await createDomHarness();
  function SliderProbe() {
    const [value, setValue] = React.useState(1.25);
    return React.createElement(SettingSlider, {
      label: '行距',
      value,
      min: 1.2,
      max: 1.3,
      step: 0.05,
      unit: 'x',
      onChange: setValue,
    });
  }
  try {
    await dom.render(React.createElement(SliderProbe));
    const input = sliderWithLabel(dom.container, '行距');
    assert.equal(input.getAttribute('aria-valuetext'), '1.25x');
    const decrease = dom.container.querySelector<HTMLButtonElement>('[aria-label="减小行距"]');
    const increase = dom.container.querySelector<HTMLButtonElement>('[aria-label="增大行距"]');
    assert.ok(decrease);
    assert.ok(increase);
    for (let i = 0; i < 3; i++) await dom.run(() => decrease.click());
    assert.equal(input.value, '1.2');
    assert.equal(input.getAttribute('aria-valuetext'), '1.2x');
    for (let i = 0; i < 4; i++) await dom.run(() => increase.click());
    assert.equal(input.value, '1.3');
    assert.equal(input.getAttribute('aria-valuetext'), '1.3x');
  } finally {
    await dom.close();
  }
});
