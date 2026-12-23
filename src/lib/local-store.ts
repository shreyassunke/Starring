import type { z } from "zod";

export type LocalStore<T> = {
  get: () => T;
  getServer: () => T;
  update: (change: (current: T) => T) => void;
  subscribe: (listener: () => void) => () => void;
};

/**
 * A value kept in localStorage, readable with useSyncExternalStore.
 * Data that fails validation is copied to `<key>.bak` before anything can overwrite it.
 * If storage is blocked, changes still last until the page is closed.
 * `oldKey` is read when `key` is empty, so data saved under a former name carries over.
 */
export function createLocalStore<T>(
  key: string,
  schema: z.ZodType<T>,
  empty: T,
  oldKey?: string,
): LocalStore<T> {
  const listeners = new Set<() => void>();
  let cache: { value: T } | null = null;

  function read(): T {
    let raw: string | null = null;
    try {
      raw = localStorage.getItem(key) ?? (oldKey ? localStorage.getItem(oldKey) : null);
      if (raw === null) return empty;
      return schema.parse(JSON.parse(raw));
    } catch {
      try {
        if (raw !== null) localStorage.setItem(`${key}.bak`, raw);
      } catch {}
      return empty;
    }
  }

  function get(): T {
    cache ??= { value: read() };
    return cache.value;
  }

  function notify() {
    listeners.forEach((l) => l());
  }

  function onStorage(e: StorageEvent) {
    if (e.key !== key && e.key !== null) return;
    cache = null;
    notify();
  }

  return {
    get,
    getServer: () => empty,
    update(change) {
      const value = change(get());
      cache = { value };
      try {
        localStorage.setItem(key, JSON.stringify(value));
      } catch {}
      notify();
    },
    subscribe(listener) {
      if (listeners.size === 0) addEventListener("storage", onStorage);
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0) removeEventListener("storage", onStorage);
      };
    },
  };
}
