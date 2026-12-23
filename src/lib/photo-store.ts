/**
 * Pictures added without an account, kept in IndexedDB because GIFs
 * don't fit in localStorage. Readable with useSyncExternalStore.
 */
const STORE = "portraits";

const listeners = new Set<() => void>();
let urls: ReadonlyMap<string, string> = new Map();
let loading: Promise<void> | null = null;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // The app's earlier name. Renaming it would lose saved pictures.
    const request = indexedDB.open("cinemax", 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run(mode: IDBTransactionMode, work: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      tx.oncomplete = () => resolve();
      // A full disk aborts the transaction instead of failing the request.
      tx.onabort = tx.onerror = () => reject(tx.error);
      work(tx.objectStore(STORE));
    });
  } finally {
    db.close();
  }
}

function setUrl(actorId: string, blob: Blob | null) {
  const next = new Map(urls);
  const old = next.get(actorId);
  if (blob) next.set(actorId, URL.createObjectURL(blob));
  else next.delete(actorId);
  urls = next;
  listeners.forEach((l) => l());
  if (old) URL.revokeObjectURL(old);
}

async function load() {
  await run("readonly", (store) => {
    store.openCursor().onsuccess = (e) => {
      const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
      if (!cursor) return;
      const id = String(cursor.key);
      if (cursor.value instanceof Blob && !urls.has(id)) setUrl(id, cursor.value);
      cursor.continue();
    };
  });
}

export const photoStore = {
  /** An object URL, or undefined when the actor has no saved picture. */
  get: (actorId: string) => urls.get(actorId),
  subscribe(listener: () => void) {
    listeners.add(listener);
    // Blocked storage only means no pictures.
    loading ??= load().catch(() => {});
    return () => listeners.delete(listener);
  },
  /** Every saved picture, for moving into an account. */
  async all(): Promise<[actorId: string, photo: Blob][]> {
    const found: [string, Blob][] = [];
    await run("readonly", (store) => {
      store.openCursor().onsuccess = (e) => {
        const cursor = (e.target as IDBRequest<IDBCursorWithValue | null>).result;
        if (!cursor) return;
        if (cursor.value instanceof Blob) found.push([String(cursor.key), cursor.value]);
        cursor.continue();
      };
    });
    return found;
  },
  /** Rejects when the browser won't store it. */
  async save(actorId: string, photo: Blob) {
    await run("readwrite", (store) => store.put(photo, actorId));
    setUrl(actorId, photo);
  },
  async remove(actorId: string) {
    setUrl(actorId, null);
    await run("readwrite", (store) => store.delete(actorId));
  },
};
