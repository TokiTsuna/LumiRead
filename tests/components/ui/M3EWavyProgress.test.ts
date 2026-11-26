import assert from 'node:assert/strict';
import test from 'node:test';
import { createElement } from 'react';
import type { AtRule, Declaration, Rule } from 'postcss';
import { M3EWavyProgress } from '@/components/ui/M3EWavyProgress';
import { TtsPlayer } from '@/components/TtsPlayer';
import { TTSContext, type TTSContextType } from '@/contexts/TTSContext';
import { UIContext, type UIContextType } from '@/contexts/UIContext';
import type { TtsState } from '@/services/tts';
import { createDomHarness } from '../../helpers/jsdomHarness';
import { getReaderStyles } from '../../helpers/readerStyles';

test('M3EWavyProgress toggles wavy/flat state, renders stop dot, and flattens under reduced-motion', async () => {
  const harness = await createDomHarness();
  try {
    await harness.render(
      createElement(M3EWavyProgress, { value: 45, active: true, 'aria-label': '播放进度' }),
    );
    const bar = harness.container.querySelector('[role="progressbar"]')!;
    assert.equal(bar.getAttribute('aria-label'), '播放进度');
    assert.equal(bar.getAttribute('aria-valuenow'), '45');
    assert.equal(bar.getAttribute('data-wavy-state'), 'wavy');
    assert.ok(
      bar.querySelector('[data-wavy-active="true"] path[vector-effect="non-scaling-stroke"]'),
    );
    assert.ok(bar.querySelector('[data-wavy-stop-dot="true"]'));
    assert.equal(harness.container.querySelector('[style]'), null);

    // Paused => flat
    await harness.render(
      createElement(M3EWavyProgress, { value: 45, active: false, 'aria-label': '播放进度' }),
    );
    assert.equal(bar.getAttribute('data-wavy-state'), 'flat');
    assert.ok(bar.querySelector('[data-wavy-stop-dot="true"]'));

    // Completed (clamped) => flat without inactive track or stop dot
    await harness.render(
      createElement(M3EWavyProgress, { value: 120, active: true, 'aria-label': '播放进度' }),
    );
    assert.equal(bar.getAttribute('aria-valuenow'), '100');
    assert.equal(bar.getAttribute('data-wavy-state'), 'flat');
    assert.equal(bar.querySelector('[data-wavy-inactive="true"]'), null);
    assert.equal(bar.querySelector('[data-wavy-stop-dot="true"]'), null);

    // Zero => flat without active wave
    await harness.render(
      createElement(M3EWavyProgress, { value: -10, active: true, 'aria-label': '播放进度' }),
    );
    assert.equal(bar.getAttribute('aria-valuenow'), '0');
    assert.equal(bar.getAttribute('data-wavy-state'), 'flat');
    assert.equal(bar.querySelector('[data-wavy-active="true"]'), null);
    assert.ok(bar.querySelector('[data-wavy-stop-dot="true"]'));
  } finally {
    await harness.close();
  }

  const sheet = await getReaderStyles();
  const reducedBlocks = sheet.nodes.filter(
    (node): node is AtRule =>
      node.type === 'atrule' &&
      node.name === 'media' &&
      node.params.includes('prefers-reduced-motion: reduce'),
  );
  const reducedDecls = new Map<string, Map<string, string>>();
  for (const media of reducedBlocks) {
    media.walkRules((rule: Rule) => {
      const map = reducedDecls.get(rule.selector) ?? new Map<string, string>();
      rule.walkDecls((decl: Declaration) => {
        map.set(decl.prop, decl.important ? `${decl.value} !important` : decl.value);
      });
      reducedDecls.set(rule.selector, map);
    });
  }
  assert.equal(
    reducedDecls.get('.m3e-wavy-amplitude')?.get('transform'),
    'scaleY(0.001) !important',
  );
  assert.equal(reducedDecls.get('.m3e-wavy-flow')?.get('animation'), 'none !important');
});

test('TtsPlayer connects M3EWavyProgress as wavy while speaking and flat when paused', async () => {
  const harness = await createDomHarness();
  try {
    const ttsValue = {} as unknown as TTSContextType;
    const uiValue = { settings: { ttsRate: 1 } } as unknown as UIContextType;
    const renderPlayer = (ttsState: TtsState) =>
      harness.render(
        createElement(
          TTSContext.Provider,
          { value: ttsValue },
          createElement(
            UIContext.Provider,
            { value: uiValue },
            createElement(TtsPlayer, {
              ttsState,
              onTogglePlayPause: () => {},
              onPrev: () => {},
              onNext: () => {},
              onStop: () => {},
              rate: 1,
              onChangeRate: () => {},
            }),
          ),
        ),
      );

    await renderPlayer({
      isPlaying: true,
      isPaused: false,
      currentText: '朗读文本',
      progress: 40,
      currentSentence: '朗读文本',
      currentSentenceIndex: 1,
      totalSentences: 3,
    });
    assert.equal(
      harness.container.querySelector('[role="progressbar"]')?.getAttribute('data-wavy-state'),
      'wavy',
    );
    const pauseButton =
      harness.container.querySelector<HTMLButtonElement>('[aria-label="暂停朗读"]')!;
    assert.equal(pauseButton.classList.contains('bg-m3e-primary'), true);
    assert.equal(pauseButton.classList.contains('rounded-m3e-md'), true);
    assert.equal(harness.container.querySelector('[style]'), null);

    await renderPlayer({
      isPlaying: false,
      isPaused: true,
      currentText: '朗读文本',
      progress: 40,
      currentSentence: '朗读文本',
      currentSentenceIndex: 1,
      totalSentences: 3,
    });
    assert.equal(
      harness.container.querySelector('[role="progressbar"]')?.getAttribute('data-wavy-state'),
      'flat',
    );
    const playButton =
      harness.container.querySelector<HTMLButtonElement>('[aria-label="继续朗读"]')!;
    assert.equal(playButton.classList.contains('bg-m3e-primary'), true);
    assert.equal(playButton.classList.contains('rounded-full'), true);
    assert.equal(harness.container.querySelector('[style]'), null);
  } finally {
    await harness.close();
  }
});
