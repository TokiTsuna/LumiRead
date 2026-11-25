import { createStore, type Store } from '@/state/createStore';

export interface NavigationPosition {
  readonly bookId: string;
  readonly chapterIndex: number;
  readonly ratio: number;
  readonly label: string;
  readonly timestamp: number;
}

export type HistoryDirection = 'back' | 'forward';

interface HistoryAvailability {
  canBack: boolean;
  canForward: boolean;
}

interface NavigationHistory {
  readonly availability: Store<HistoryAvailability>;
  push(position: NavigationPosition): void;
  peek(direction: HistoryDirection): NavigationPosition | undefined;
  back(current?: NavigationPosition): NavigationPosition | undefined;
  forward(current?: NavigationPosition): NavigationPosition | undefined;
  canBack(): boolean;
  canForward(): boolean;
  clearForBook(bookId: string): void;
}

const HISTORY_LIMIT = 50;

export function createNavigationHistory(): NavigationHistory {
  const entries: Record<HistoryDirection, NavigationPosition[]> = { back: [], forward: [] };
  const availability = createStore({ canBack: false, canForward: false });

  function publish(): void {
    const canBack = entries.back.length > 0;
    const canForward = entries.forward.length > 0;
    availability.setState(state =>
      state.canBack === canBack && state.canForward === canForward
        ? state
        : { canBack, canForward },
    );
  }

  function move(direction: HistoryDirection, current?: NavigationPosition) {
    const target = entries[direction].pop();
    if (!target) return undefined;
    if (current) entries[direction === 'back' ? 'forward' : 'back'].push(current);
    publish();
    return target;
  }

  return {
    availability,
    push(position) {
      entries.back.push(position);
      if (entries.back.length > HISTORY_LIMIT) entries.back.shift();
      entries.forward.length = 0;
      publish();
    },
    peek: direction => entries[direction].at(-1),
    back: current => move('back', current),
    forward: current => move('forward', current),
    canBack: () => availability.getState().canBack,
    canForward: () => availability.getState().canForward,
    clearForBook(bookId) {
      entries.back = entries.back.filter(entry => entry.bookId !== bookId);
      entries.forward = entries.forward.filter(entry => entry.bookId !== bookId);
      publish();
    },
  };
}
