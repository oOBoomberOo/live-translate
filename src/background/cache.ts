/**
 * Two-level cache: memory for this service worker's lifetime, IndexedDB beyond
 * it. The disk level is best effort, so any storage failure is just a miss.
 */
const DB_NAME = 'live-translate';
const STORES = ['ocr', 'translation'] as const;
type StoreName = (typeof STORES)[number];

const TTL_MS = 30 * 24 * 60 * 60 * 1000;
const TOUCH_AFTER_MS = 24 * 60 * 60 * 1000;
const PRUNE_EVERY_WRITES = 200;

interface Row<T> {
  key: string;
  value: T;
  usedAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      for (const name of STORES) {
        request.result.createObjectStore(name, { keyPath: 'key' }).createIndex('usedAt', 'usedAt');
      }
    };
    request.onsuccess = () => {
      request.result.onversionchange = () => {
        request.result.close();
        dbPromise = null;
      };
      resolve(request.result);
    };
    request.onerror = () => reject(request.error);
  }).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

export class PersistentCache<T> {
  private memory = new Map<string, T>();
  private writes = 0;

  constructor(
    private store: StoreName,
    private limits: { memory: number; disk: number },
  ) {}

  async get(key: string): Promise<T | undefined> {
    return (await this.getMany([key])).get(key);
  }

  async getMany(keys: string[]): Promise<Map<string, T>> {
    const found = new Map<string, T>();
    const missing: string[] = [];
    for (const key of keys) {
      const value = this.memory.get(key);
      if (value === undefined) {
        missing.push(key);
      } else {
        this.remember(key, value);
        found.set(key, value);
      }
    }
    if (missing.length === 0) return found;

    try {
      const db = await openDb();
      const store = db.transaction(this.store).objectStore(this.store);
      const rows = await Promise.all(missing.map((key) => settled<Row<T> | undefined>(store.get(key))));
      const now = Date.now();
      const stale: Row<T>[] = [];
      for (const row of rows) {
        if (!row || now - row.usedAt > TTL_MS) continue;
        this.remember(row.key, row.value);
        found.set(row.key, row.value);
        if (now - row.usedAt > TOUCH_AFTER_MS) stale.push({ ...row, usedAt: now });
      }
      if (stale.length > 0) void this.write(stale);
    } catch {
      // Treated as a miss.
    }
    return found;
  }

  /** Available in memory at once; the disk write finishes in the background. */
  set(entries: Iterable<[string, T]>, options: { persist: boolean }): void {
    const now = Date.now();
    const rows: Row<T>[] = [];
    for (const [key, value] of entries) {
      this.remember(key, value);
      rows.push({ key, value, usedAt: now });
    }
    if (options.persist && rows.length > 0) void this.write(rows);
  }

  async clear(): Promise<void> {
    this.memory.clear();
    const db = await openDb();
    await settled(db.transaction(this.store, 'readwrite').objectStore(this.store).clear());
  }

  private remember(key: string, value: T): void {
    this.memory.delete(key);
    this.memory.set(key, value);
    if (this.memory.size > this.limits.memory) {
      this.memory.delete(this.memory.keys().next().value as string);
    }
  }

  private async write(rows: Row<T>[]): Promise<void> {
    try {
      const db = await openDb();
      const store = db.transaction(this.store, 'readwrite').objectStore(this.store);
      await Promise.all(rows.map((row) => settled(store.put(row))));
      this.writes += rows.length;
      if (this.writes >= PRUNE_EVERY_WRITES) {
        this.writes = 0;
        await this.prune();
      }
    } catch {
      // The entry simply is not persisted.
    }
  }

  /** Drop the least recently used rows beyond the disk limit. */
  async prune(): Promise<void> {
    const db = await openDb();
    const store = db.transaction(this.store, 'readwrite').objectStore(this.store);
    let excess = (await settled(store.count())) - this.limits.disk;
    if (excess <= 0) return;
    await new Promise<void>((resolve, reject) => {
      const request = store.index('usedAt').openCursor();
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const cursor = request.result;
        if (!cursor || excess-- <= 0) return resolve();
        cursor.delete();
        cursor.continue();
      };
    });
  }
}
