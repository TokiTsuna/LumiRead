import type { AmbientSoundType } from '@/schemas/reader';

type PlayingSound = Exclude<AmbientSoundType, 'off'>;

interface AmbientAudio {
  setSound(type: AmbientSoundType, volume: number): void;
  stop(): void;
}

interface SoundGraph {
  type: PlayingSound;
  gain: GainNode;
  volume: number;
  dispose(): void;
}

const CUTOFF: Record<PlayingSound, number> = { white: 8000, pink: 5500, brown: 850, rain: 2600 };

function whiteNoise(): number {
  return Math.random() * 2 - 1;
}

function makePinkNoise(): () => number {
  // Voss–McCartney: update one row per sample, at successively halved rates.
  const rows = new Float32Array(12).map(whiteNoise);
  let sum = rows.reduce((total, row) => total + row, 0);
  let counter = 0;
  const mask = (1 << rows.length) - 1;
  return () => {
    counter = (counter + 1) & mask;
    if (counter !== 0) {
      const row = 31 - Math.clz32(counter & -counter);
      const next = whiteNoise();
      sum += next - rows[row];
      rows[row] = next;
    }
    return (sum + whiteNoise()) / (rows.length + 1);
  };
}

function makeNoise(type: PlayingSound, sampleRate: number): () => number {
  if (type === 'white') return () => whiteNoise() * 0.42;
  if (type === 'brown') {
    const decay = Math.exp((-2 * Math.PI * 25) / sampleRate);
    const input = 0.32 * Math.sqrt(1 - decay * decay);
    let value = 0;
    return () => {
      value = decay * value + input * whiteNoise();
      return Math.tanh(value);
    };
  }
  const pinkNoise = makePinkNoise();
  return type === 'pink' ? pinkNoise : () => 0.75 * pinkNoise() + 0.22 * whiteNoise();
}

function makeLoop(context: AudioContext, type: PlayingSound): AudioBuffer {
  const { sampleRate } = context;
  const buffer = context.createBuffer(1, sampleRate * 6, sampleRate);
  const samples = buffer.getChannelData(0);
  const next = makeNoise(type, sampleRate);
  for (let i = 0; i < samples.length; i++) samples[i] = next();
  // Crossfade the start with the continuation so low-frequency noise has no seam click.
  const fade = Math.floor(sampleRate * 0.04);
  for (let i = 0; i < fade; i++) {
    const mix = i / fade;
    samples[i] = next() * (1 - mix) + samples[i] * mix;
  }
  return buffer;
}

function startRainModulation(context: AudioContext, cutoff: AudioParam): () => void {
  const oscillator = context.createOscillator();
  const depth = context.createGain();
  oscillator.frequency.value = 0.17;
  depth.gain.value = 620;
  oscillator.connect(depth);
  depth.connect(cutoff);
  oscillator.start();
  return () => {
    oscillator.stop();
    oscillator.disconnect();
    depth.disconnect();
  };
}

function startSound(context: AudioContext, type: PlayingSound): SoundGraph {
  const source = context.createBufferSource();
  source.buffer = makeLoop(context, type);
  source.loop = true;
  const filter = context.createBiquadFilter();
  filter.type = 'lowpass';
  filter.frequency.value = Math.min(CUTOFF[type], context.sampleRate * 0.43);
  filter.Q.value = 0;
  const gain = context.createGain();
  gain.gain.value = 0;
  source.connect(filter);
  filter.connect(gain);
  gain.connect(context.destination);
  const stopModulation =
    type === 'rain' ? startRainModulation(context, filter.frequency) : undefined;
  source.start();
  return {
    type,
    gain,
    volume: 0,
    dispose() {
      source.stop();
      source.disconnect();
      filter.disconnect();
      gain.disconnect();
      stopModulation?.();
    },
  };
}

function openAudioContext(): AudioContext | undefined {
  if (typeof window !== 'undefined' && typeof window.AudioContext === 'function') {
    return new window.AudioContext();
  }
}

export function createAmbientAudio(open = openAudioContext): AmbientAudio {
  let context: AudioContext | undefined;
  let graph: SoundGraph | undefined;

  function stop(): void {
    const previous = context;
    context = undefined;
    graph?.dispose();
    graph = undefined;
    if (previous && previous.state !== 'closed') {
      void previous.close().catch(error => console.warn('关闭环境音景失败', error));
    }
  }

  return {
    setSound(type, volume) {
      if (type === 'off') {
        stop();
        return;
      }
      try {
        context ??= open();
        if (!context) return;
        if (graph?.type !== type) {
          graph?.dispose();
          graph = undefined;
          graph = startSound(context, type);
        }
        const level = Math.max(0, Math.min(1, volume));
        if (level !== graph.volume) {
          graph.gain.gain.setTargetAtTime(level, context.currentTime, 0.015);
          graph.volume = level;
        }
        if (context.state === 'suspended' || context.state === 'interrupted') {
          const active = context;
          void active.resume().catch(error => {
            if (context === active) console.warn('启动环境音景失败', error);
          });
        }
      } catch (error) {
        stop();
        console.warn('创建环境音景失败', error);
      }
    },
    stop,
  };
}
