import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';
import { App } from '@/App';
import { SettingsModal } from '@/components/SettingsModal';
import { SettingSlider } from '@/components/settings/SettingSlider';
import { DEFAULT_SETTINGS, StorageService } from '@/services/storage';
import { TtsService, ttsService } from '@/services/tts';
import { useTtsSelector } from '@/hooks/useTTS';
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
    await StorageService.saveSettings({
      ...DEFAULT_SETTINGS,
      fontSize: 24,
      lineHeight: 1.7,
      textReplaceRules: [{ find: '旧词', replace: '新词', enabled: true }],
    });
    await app.render(React.createElement(SettingsModal));
    await app.run(() => app.ui.setIsSettingsOpen(true));
    assert.ok(app.document.body.querySelector('[role="dialog"]'));
    const tab = (text: string) => buttonWithText(app.document.body, text);
    assert.equal(tab('排版与版式').getAttribute('aria-selected'), 'true');
    assert.equal(sliderWithLabel(app.document.body, '字号').value, '24');
    await app.run(() =>
      app.document.body.querySelector<HTMLButtonElement>('[aria-label="增大字号"]')!.click(),
    );
    assert.equal(app.ui.settings.fontSize, 25);
    assert.equal(
      sliderWithLabel(app.document.body, '字号').getAttribute('aria-valuetext'),
      '25 px',
    );
    assert.equal(
      app.document.body.querySelector<HTMLElement>('[data-settings-preview="paragraph"]')?.style
        .fontSize,
      '25px',
    );
    await app.run(() =>
      app.document.body.querySelector<HTMLButtonElement>('[aria-label="增大行距"]')!.click(),
    );
    assert.equal(app.ui.settings.lineHeight, 1.75, '小数步长应精确更新');

    const input = sliderWithLabel(app.document.body, '字号');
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

    await app.run(() => {
      const active = tab('排版与版式');
      active.focus();
      active.dispatchEvent(
        new app.window.KeyboardEvent('keydown', {
          key: 'ArrowRight',
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    assert.equal(app.document.activeElement, tab('外观与主题'));
    assert.equal(tab('排版与版式').tabIndex, -1);
    const panel = app.document.getElementById(tab('外观与主题').getAttribute('aria-controls')!);
    assert.equal(panel?.getAttribute('role'), 'tabpanel');
    assert.equal(panel?.getAttribute('aria-labelledby'), tab('外观与主题').id);
    assert.equal(tab('外观与主题').getAttribute('aria-selected'), 'true');
    assert.equal(tab('排版与版式').getAttribute('aria-selected'), 'false');
    assert.equal(app.document.body.querySelector('input[type="range"]'), null);
    const dark = THEME_CONFIGS.find(theme => theme.id === 'dark');
    assert.ok(dark);
    await app.run(async () => {
      await import('@/components/settings/SettingsAppearanceTab');
    });
    await app.run(() => buttonWithText(app.document.body, dark.name).click());
    assert.equal(app.ui.settings.theme, 'dark');
    const mermaidSwitch = Array.from(
      app.document.body.querySelectorAll<HTMLButtonElement>('[role="switch"]'),
    ).find(button => {
      const labelId = button.getAttribute('aria-labelledby');
      return (
        labelId && app.document.getElementById(labelId)?.textContent === 'Mermaid 矢量图表引擎'
      );
    });
    assert.ok(mermaidSwitch);
    await app.run(() => mermaidSwitch.click());
    assert.equal(app.ui.settings.enableMermaid, !DEFAULT_SETTINGS.enableMermaid);
    assert.equal(
      mermaidSwitch.getAttribute('aria-checked'),
      String(!DEFAULT_SETTINGS.enableMermaid),
    );
    assert.equal(buttonWithText(app.document.body, '经典矢量').disabled, true);

    const lineNumbersSwitch = Array.from(
      app.document.body.querySelectorAll<HTMLButtonElement>('[role="switch"]'),
    ).find(button => {
      const labelId = button.getAttribute('aria-labelledby');
      return labelId && app.document.getElementById(labelId)?.textContent === '显示代码行号';
    });
    assert.ok(lineNumbersSwitch);
    assert.equal(lineNumbersSwitch.getAttribute('aria-checked'), 'false');
    await app.run(() => lineNumbersSwitch.click());
    assert.equal(lineNumbersSwitch.getAttribute('aria-checked'), 'true');
    assert.equal(app.document.body.querySelectorAll('[data-preview-line-number]').length, 3);
    await app.run(() => clock.advance(250));
    await serializedWriteQueue.flush();
    assert.equal((await StorageService.getSettings()).showCodeLineNumbers, true);

    await app.run(() => tab('语音与朗读').click());
    assert.equal(tab('语音与朗读').getAttribute('aria-selected'), 'true');
    assert.equal(app.document.body.querySelector('[data-settings-preview="body"]'), null);
    assert.match(app.document.body.textContent ?? '', /实时试听台/);
    assert.equal(
      sliderWithLabel(app.document.body, '朗读语速').value,
      String(DEFAULT_SETTINGS.ttsRate),
    );
    await app.run(() =>
      app.document.body.querySelector<HTMLButtonElement>('[aria-label="增大朗读语速"]')!.click(),
    );
    assert.equal(app.ui.settings.ttsRate, 1.05);
    await app.run(() => buttonWithText(app.document.body, '1.25x').click());
    assert.equal(sliderWithLabel(app.document.body, '朗读语速').value, '1.25');
    await app.run(() => tab('专注阅读').click());
    const focusPanel = app.document.getElementById(tab('专注阅读').getAttribute('aria-controls')!)!;
    const ruler = focusPanel.querySelector<HTMLButtonElement>('[role="switch"]')!;
    assert.equal(ruler.getAttribute('aria-checked'), 'false');
    await app.run(() => ruler.click());
    assert.equal(app.ui.settings.focusRulerEnabled, true);
    assert.equal(sliderWithLabel(focusPanel, '阅读带高度').value, '48');
    assert.equal(sliderWithLabel(focusPanel, '遮罩暗度').getAttribute('aria-valuetext'), '35%');
    await app.run(() =>
      focusPanel.querySelectorAll<HTMLButtonElement>('[role="switch"]')[1].click(),
    );
    assert.equal(app.ui.settings.bionicEmphasisEnabled, true);
    assert.equal(sliderWithLabel(focusPanel, '环境音量').disabled, true);
    await app.run(() => buttonWithText(focusPanel, '柔和雨声').click());
    assert.equal(sliderWithLabel(focusPanel, '环境音量').disabled, false);
    await app.run(() =>
      focusPanel.querySelector<HTMLButtonElement>('[aria-label="增大环境音量"]')!.click(),
    );
    assert.equal(app.ui.settings.ambientSoundType, 'rain');
    assert.equal(app.ui.settings.ambientSoundVolume, 0.26);
    await app.run(() => tab('快捷键指南').click());
    assert.equal(tab('快捷键指南').getAttribute('aria-selected'), 'true');
    assert.match(app.document.body.textContent ?? '', /全局键盘快捷键/);
    const keys = Array.from(app.document.body.querySelectorAll('kbd'), key => key.textContent);
    assert.match(app.document.body.textContent ?? '', /添加当前位置书签/);
    assert.ok(keys.includes('Ctrl'));
    assert.ok(keys.includes('D'));
    assert.ok(keys.includes('Space'));
    assert.ok(keys.includes('Page Up'));
    assert.ok(keys.includes('Page Down'));
    assert.equal(app.document.body.querySelector('input[type="range"]'), null);

    const reset = buttonWithText(app.document.body, '恢复默认设置');
    await app.run(() => reset.click());
    const confirmation = app.document.querySelector<HTMLElement>('[data-modal="settings-reset"]')!;
    assert.match(confirmation.textContent ?? '', /清空/);
    assert.equal(app.ui.settings.textReplaceRules?.length, 1);
    assert.equal(app.document.activeElement, buttonWithText(confirmation, '取消'));
    await app.run(() => buttonWithText(confirmation, '取消').click());
    assert.equal(app.ui.settings.fontSize, 30);
    await app.run(() => reset.click());
    await app.run(() =>
      buttonWithText(
        app.document.querySelector<HTMLElement>('[data-modal="settings-reset"]')!,
        '恢复默认',
      ).click(),
    );
    assert.deepEqual(app.ui.settings, DEFAULT_SETTINGS);
    assert.match(app.document.body.textContent ?? '', /已恢复默认/);
    await app.run(() => clock.advance(1999));
    assert.match(app.document.body.textContent ?? '', /已恢复默认/);
    await app.run(() => clock.advance(1));
    assert.doesNotMatch(app.document.body.textContent ?? '', /已恢复默认/);
    await app.run(() => tab('排版与版式').click());
    assert.equal(
      sliderWithLabel(app.document.body, '字号').value,
      String(DEFAULT_SETTINGS.fontSize),
    );
    await serializedWriteQueue.flush();
    assert.deepEqual(await StorageService.getSettings(), DEFAULT_SETTINGS);
    await app.run(() =>
      app.document.querySelector<HTMLButtonElement>('[aria-label="关闭设置"]')!.click(),
    );
    assert.equal(app.ui.isSettingsOpen, false);
    const overlay = app.document.querySelector('[data-modal="settings"]');
    assert.equal(overlay?.getAttribute('data-exiting'), 'true');
    await app.run(() => clock.advance(119));
    assert.equal(overlay?.isConnected, true);
    await app.run(() => clock.advance(1));
    assert.equal(app.document.body.querySelector('[role="dialog"]'), null);
  } finally {
    await app.close();
  }
});

test('App 关闭 SettingsModal 后仍保留 120ms 的 Portal 退场', async t => {
  const clock = installTestClock(t);
  const dom = await createDomHarness();
  try {
    await dom.render(React.createElement(App));
    const trigger = dom.container.querySelector<HTMLButtonElement>('[title="排版与阅读设置"]');
    assert.ok(trigger);
    trigger.focus();
    await dom.run(() => trigger.click());
    const overlay = dom.document.querySelector<HTMLElement>('[data-modal="settings"]');
    assert.ok(overlay);
    await dom.run(() =>
      overlay.querySelector<HTMLButtonElement>('[aria-label="关闭设置"]')!.click(),
    );
    assert.equal(overlay.getAttribute('data-exiting'), 'true');
    await dom.run(() => clock.advance(119));
    assert.equal(overlay.isConnected, true);
    await dom.run(() => clock.advance(1));
    assert.equal(overlay.isConnected, false);
    assert.equal(dom.document.activeElement === trigger, true);
  } finally {
    await dom.close();
  }
});

test('设置页试听和停止更新全局 TTS Store，试听没有正文朗读位置', async t => {
  const spoken: SpeechSynthesisUtterance[] = [];
  const service = new TtsService({
    engine: {
      speaking: false,
      pending: false,
      getVoices: () => [],
      speak: utterance => spoken.push(utterance),
      cancel() {},
      pause() {},
      resume() {},
    },
  });
  class Utterance {
    constructor(public text: string) {}
  }
  t.mock.method(ttsService, 'subscribe', service.subscribe.bind(service));
  t.mock.method(ttsService, 'getState', service.getState.bind(service));
  t.mock.method(ttsService, 'speakSample', service.speakSample.bind(service));
  t.mock.method(ttsService, 'stop', service.stop.bind(service));
  const app = await createAppHarness({ overrides: { SpeechSynthesisUtterance: Utterance } });
  function SpeechProbe(): React.ReactNode {
    const playback = useTtsSelector(state => state.ttsState.isPlaying);
    const readingPosition = useTtsSelector(state => state.readingPosition);
    return React.createElement('output', null, `${playback}:${readingPosition === null}`);
  }

  try {
    await app.render(
      React.createElement(
        React.Fragment,
        null,
        React.createElement(SettingsModal),
        React.createElement(SpeechProbe),
      ),
    );
    await app.run(() => app.ui.setIsSettingsOpen(true));
    await app.run(() => buttonWithText(app.document.body, '语音与朗读').click());
    await app.run(() => buttonWithText(app.document.body, '测试发音').click());
    assert.equal(spoken.length, 1);
    assert.match(spoken[0].text, /欢迎使用 LumiRead/);
    assert.equal(app.container.querySelector('output')?.textContent, 'true:true');
    const earlierWords = app.document.querySelectorAll('[data-sample-spoken]').length;
    await app.run(() => {
      spoken[0].onboundary?.call(
        spoken[0],
        Object.assign(new app.window.Event('boundary'), { charIndex: 12 }) as SpeechSynthesisEvent,
      );
    });
    assert.ok(app.document.querySelectorAll('[data-sample-spoken]').length > earlierWords);
    await app.run(() => buttonWithText(app.document.body, '停止播放').click());
    assert.equal(app.container.querySelector('output')?.textContent, 'false:true');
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

test('SettingsModal 实时排版预览随竖排书写方向与繁简转换开关实时联动', async () => {
  const dom = await createDomHarness();
  try {
    await import('@/utils/chineseScript');
    await dom.render(
      React.createElement(SettingsModal, {
        isOpen: true,
        settings: {
          ...DEFAULT_SETTINGS,
          writingMode: 'vertical-rl',
          scriptConversion: 's2t',
        },
        onUpdateSettings: () => {},
      }),
    );
    await dom.run(async () => {
      await Promise.resolve();
    });
    const body = dom.document.querySelector<HTMLElement>('[data-settings-preview="body"]')!;
    assert.ok(body);
    assert.equal(body.getAttribute('data-writing-mode'), 'vertical-rl');
    assert.equal(body.classList.contains('reader-content--vertical'), true);
    const firstParagraph = dom.document.querySelector<HTMLElement>(
      '[data-settings-preview="paragraph"]',
    )!;
    assert.match(firstParagraph.textContent ?? '', /窗邊的書翻到/);
    assert.match(dom.document.body.textContent ?? '', /竖排 · 转繁体/);
  } finally {
    await dom.close();
  }
});
