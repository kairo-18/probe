import { useCallback, useRef, useSyncExternalStore } from 'react';

export interface Store<T> { get(): T; set(patch: Partial<T> | ((s: T) => Partial<T> | T)): void; subscribe: (fn: () => void) => () => void }
export function createStore<T extends object>(init: T): Store<T> {
  let state = init;
  const subs = new Set<() => void>();
  return {
    get: () => state,
    set(patch) {
      const p = typeof patch === 'function' ? patch(state) : patch;
      if (p === state) return;
      state = { ...state, ...p };
      // Copied: a subscriber may subscribe or unsubscribe others while this runs.
      // oxlint-disable-next-line unicorn/no-useless-spread
      for (const fn of [...subs]) fn();
    },
    subscribe(fn) { subs.add(fn); return () => { subs.delete(fn); }; },
  };
}

export function shallow(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || !a || !b) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => Object.is((a as never)[k], (b as never)[k]));
}

/** Re-renders only when the selected value changes (shallow for objects and arrays). */
export function useStore<T, R>(store: Store<T>, select: (s: T) => R): R {
  const last = useRef<{ v: R } | null>(null);
  const snap = useCallback(() => {
    const v = select(store.get());
    if (last.current && shallow(last.current.v, v)) return last.current.v;
    last.current = { v };
    return v;
  }, [store, select]);
  return useSyncExternalStore(store.subscribe, snap);
}
