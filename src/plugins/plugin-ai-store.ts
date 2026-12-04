import { createStore } from '@/state/createStore';
import type { LumiPluginHost } from './registry';
import { pluginErrorMessage } from './plugin-runtime';

type Request = LumiPluginHost['network']['request'];

interface Answer {
  phase: 'idle' | 'streaming' | 'ready' | 'error';
  text: string;
  error?: string;
}

export function createAIStore() {
  const store = createStore<Answer>({ phase: 'idle', text: '' });
  let current: AbortController | undefined;
  function stop(): void {
    current?.abort();
    current = undefined;
  }
  async function start(request: Request, call: Parameters<Request>[0]): Promise<void> {
    stop();
    const controller = new AbortController();
    current = controller;
    let text = '';
    let timer: ReturnType<typeof setTimeout> | undefined;
    store.setState(() => ({ phase: 'streaming', text }));
    try {
      const result = await request(call, controller.signal, delta => {
        if (controller.signal.aborted || current !== controller) return;
        text += delta;
        timer ??= setTimeout(() => {
          timer = undefined;
          if (current === controller) store.setState(() => ({ phase: 'streaming', text }));
        }, 48);
      });
      if (current !== controller) return;
      if (result.ok) store.setState(() => ({ phase: 'ready', text }));
      else
        store.setState(() => ({
          phase: 'error',
          text: '',
          error: pluginErrorMessage(result.code),
        }));
    } catch {
      if (current === controller)
        store.setState(() => ({ phase: 'error', text: '', error: 'AI 请求失败。' }));
    } finally {
      clearTimeout(timer);
      if (current === controller) current = undefined;
    }
  }
  return {
    store,
    start,
    stop,
    cancel() {
      stop();
      store.setState(() => ({ phase: 'idle', text: '' }));
    },
  };
}
