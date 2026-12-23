/** Files kept without an account, in IndexedDB because they don't fit in localStorage. */
const STORES = ["portraits", "files"] as const;

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    // The app's earlier name. Renaming it would lose saved pictures.
    const request = indexedDB.open("cinemax", 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const name of STORES) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name);
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function runOn(name: (typeof STORES)[number], mode: IDBTransactionMode, work: (store: IDBObjectStore) => void): Promise<void> {
  const db = await openDb();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(name, mode);
      tx.oncomplete = () => resolve();
      // A full disk aborts the transaction instead of failing the request.
      tx.onabort = tx.onerror = () => reject(tx.error);
      work(tx.objectStore(name));
    });
  } finally {
    db.close();
  }
}

/** One kind of file, keyed by id. Readable with useSyncExternalStore. */
function createBlobStore(name: (typeof STORES)[number]) {
  const listeners = new Set<() => void>();
  let urls: ReadonlyMap<string, string> = new Map();
  let loading: Promise<void> | null = null;
  const run = (mode: IDBTransactionMode, work: (store: IDBObjectStore) => void) => runOn(name, mode, work);

  function setUrl(id: string, blob: Blob | null) {
    const next = new Map(urls);
    const old = next.get(id);
    if (blob) next.set(id, URL.createObjectURL(blob));
    else next.delete(id);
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

  return {
    /** An object URL, or undefined when there is nothing saved under that id. */
    get: (id: string) => urls.get(id),
    subscribe(listener: () => void) {
      listeners.add(listener);
      // Blocked storage only means nothing to show.
      loading ??= load().catch(() => {});
      return () => listeners.delete(listener);
    },
    /** Everything saved, for moving into an account. */
    async all(): Promise<[id: string, blob: Blob][]> {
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
    async save(id: string, blob: Blob) {
      await run("readwrite", (store) => store.put(blob, id));
      setUrl(id, blob);
    },
    async remove(id: string) {
      setUrl(id, null);
      await run("readwrite", (store) => store.delete(id));
    },
  };
}

/** Pictures of actors, by actor id. */
export const photoStore = createBlobStore("portraits");
/** Videos and pictures of scenes, by file id. */
export const fileStore = createBlobStore("files");
