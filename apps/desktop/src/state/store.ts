import { useCallback, useRef, useSyncExternalStore } from 'react';

export interface Store<T> {
  get(): T;
  set(patch: Partial<T> | ((state: T) => Partial<T> | T)): void;
  subscribe: (listener: () => void) => () => void;
}

export function createStore<T extends object>(initialState: T): Store<T> {
  let state = initialState;
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      const changes = typeof patch === 'function' ? patch(state) : patch;
      if (changes === state) return;
      state = { ...state, ...changes };
      // Copied: a listener may subscribe or unsubscribe others while this runs.
      // oxlint-disable-next-line unicorn/no-useless-spread
      for (const listener of [...listeners]) listener();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

export function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.is((a as never)[key], (b as never)[key]));
}

/** Re-renders only when the selected value changes (shallow for objects and arrays). */
export function useStore<T, R>(store: Store<T>, select: (state: T) => R): R {
  const lastSelection = useRef<{ value: R } | null>(null);
  const getSnapshot = useCallback(() => {
    const value = select(store.get());
    if (lastSelection.current && shallowEqual(lastSelection.current.value, value)) return lastSelection.current.value;
    lastSelection.current = { value };
    return value;
  }, [store, select]);
  return useSyncExternalStore(store.subscribe, getSnapshot);
}
