import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';

export interface Store<S> {
  getState(): S;
  setState(update: (state: S) => S): void;
  subscribe(listener: () => void): () => void;
}

type StoreReader<S> = Pick<Store<S>, 'getState' | 'subscribe'>;

export function createStore<S>(initial: S): Store<S> {
  let state = initial;
  const listeners = new Set<() => void>();
  return {
    getState: () => state,
    setState(update) {
      const next = update(state);
      if (Object.is(next, state)) return;
      state = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
}

const noopSubscribe = () => () => {};
const missingStore = (): never => {
  throw new Error('A store or a compatibility value is required');
};

function createCommittedSelection<T>() {
  let selection: { value: T } | undefined;
  return {
    read: () => selection,
    commit: (value: T) => {
      selection = { value };
    },
  };
}

function selectSnapshot<S, T>(
  store: StoreReader<S>,
  selector: (state: S) => T,
  equal: (a: T, b: T) => boolean,
  getCommitted: () => { value: T } | undefined,
): () => T {
  let last: { state: S; value: T } | undefined;
  return () => {
    const state = store.getState();
    if (last && Object.is(last.state, state)) return last.value;
    const next = selector(state);
    const previous = last ?? getCommitted();
    const value = previous && equal(previous.value, next) ? previous.value : next;
    last = { state, value };
    return value;
  };
}

export function useStoreSelector<S, T>(
  store: StoreReader<S> | undefined,
  selector: (state: S) => T,
  equal: (a: T, b: T) => boolean = Object.is,
  getFallback: () => T = missingStore,
): T {
  const [committed] = useState(createCommittedSelection<T>);
  const getSnapshot = useMemo(() => {
    if (store) return selectSnapshot(store, selector, equal, committed.read);
    const fallback = getFallback();
    return () => fallback;
  }, [store, selector, equal, committed, getFallback]);
  const value = useSyncExternalStore(store?.subscribe ?? noopSubscribe, getSnapshot, getSnapshot);
  useEffect(() => {
    committed.commit(value);
  }, [committed, value]);
  return value;
}

export function shallowEqual<T extends Record<string, unknown>>(a: T, b: T): boolean {
  return (
    Object.is(a, b) ||
    (Object.keys(a).length === Object.keys(b).length &&
      Object.keys(a).every(key => Object.hasOwn(b, key) && Object.is(a[key], b[key])))
  );
}
