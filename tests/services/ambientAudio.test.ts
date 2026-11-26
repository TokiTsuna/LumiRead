import assert from 'node:assert/strict';
import test from 'node:test';
import { createAmbientAudio } from '@/services/ambientAudio';

test('AudioContext 缺失时，环境音景可安全选择、调音量和关闭', () => {
  assert.equal(typeof globalThis.window, 'undefined');
  const player = createAmbientAudio();
  assert.doesNotThrow(() => {
    player.setSound('white', 0.25);
    player.setSound('rain', 1);
    player.setSound('off', 1);
    player.stop();
  });
});

test('环境音景循环合成四种声音，音量复用节点，切换和关闭释放节点', async t => {
  let seed = 10;
  t.mock.method(Math, 'random', () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  });
  const param = () => ({
    value: 0,
    setTargetAtTime(value: number) {
      this.value = value;
    },
  });
  const node = () => ({ connect: t.mock.fn(), disconnect: t.mock.fn() });
  const createBuffer = t.mock.fn((_channels: number, length: number) => {
    const samples = new Float32Array(length);
    return { getChannelData: () => samples };
  });
  const createBufferSource = t.mock.fn(() => ({
    ...node(),
    loop: false,
    start: t.mock.fn(),
    stop: t.mock.fn(),
  }));
  const createBiquadFilter = t.mock.fn(() => ({
    ...node(),
    type: '',
    frequency: param(),
    Q: param(),
  }));
  const createGain = t.mock.fn(() => ({ ...node(), gain: param() }));
  const createOscillator = t.mock.fn(() => ({
    ...node(),
    frequency: param(),
    start: t.mock.fn(),
    stop: t.mock.fn(),
  }));
  const resume = t.mock.fn(async () => {});
  const close = t.mock.fn(async () => {});
  const context = {
    sampleRate: 8000,
    currentTime: 0,
    state: 'suspended',
    destination: {},
    createBuffer,
    createBufferSource,
    createBiquadFilter,
    createGain,
    createOscillator,
    resume,
    close,
  };
  const open = t.mock.fn(() => context as unknown as AudioContext);
  const player = createAmbientAudio(open);
  player.setSound('off', 0.25);
  assert.equal(open.mock.callCount(), 0);

  for (const sound of ['white', 'pink', 'brown', 'rain'] as const) {
    player.setSound(sound, 0.25);
    const samples = createBuffer.mock.calls.at(-1)!.result!.getChannelData();
    assert.ok(samples.length >= 8000);
    assert.ok(samples.some(sample => sample !== 0));
    assert.ok(samples.every(sample => Number.isFinite(sample) && Math.abs(sample) <= 1));
    assert.equal(createBufferSource.mock.calls.at(-1)!.result!.loop, true);
    assert.equal(createBiquadFilter.mock.calls.at(-1)!.result!.type, 'lowpass');
  }
  assert.equal(open.mock.callCount(), 1);
  assert.ok(resume.mock.callCount() > 0);
  const sources = createBufferSource.mock.calls.map(call => call.result!);
  assert.ok(sources.slice(0, 3).every(source => source.stop.mock.callCount() === 1));
  const gains = createGain.mock.calls.map(call => call.result!);
  const output = gains.find(
    gain => gain.gain.value === 0.25 && gain.disconnect.mock.callCount() === 0,
  )!;
  assert.ok(output);
  player.setSound('rain', 0);
  assert.equal(output.gain.value, 0);
  assert.equal(createBufferSource.mock.callCount(), 4);

  player.setSound('off', 0);
  assert.equal(sources[3].stop.mock.callCount(), 1);
  assert.ok(sources.every(source => source.disconnect.mock.callCount() === 1));
  assert.equal(createOscillator.mock.calls[0].result!.stop.mock.callCount(), 1);
  assert.equal(close.mock.callCount(), 1);
  player.stop();
  assert.equal(close.mock.callCount(), 1);
});
