const DB_NAME = 'unbrick_offline_db';
const STORE_NAME = 'pending_step_sync';
const DB_VERSION = 1;

export interface PendingStepSyncRecord {
  repairId: string;
  completedStepIds: number[];
  updatedAt: number;
}

function openStepDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !('indexedDB' in window)) {
      reject(new Error('IndexedDB unavailable'));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'repairId' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Failed to open IndexedDB'));
  });
}

export async function enqueuePendingStepSync(
  repairId: string,
  completedStepIds: number[],
): Promise<void> {
  try {
    const db = await openStepDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({
        repairId,
        completedStepIds,
        updatedAt: Date.now(),
      } satisfies PendingStepSyncRecord);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error ?? new Error('Failed to enqueue step'));
    });
    db.close();
  } catch {
    // Graceful no-op in non-IDB environments
  }
}

export async function getPendingStepSync(
  repairId: string,
): Promise<PendingStepSyncRecord | null> {
  try {
    const db = await openStepDb();
    const record = await new Promise<PendingStepSyncRecord | null>(
      (resolve, reject) => {
        const tx = db.transaction(STORE_NAME, 'readonly');
        const store = tx.objectStore(STORE_NAME);
        const req = store.get(repairId);
        req.onsuccess = () =>
          resolve((req.result as PendingStepSyncRecord | undefined) ?? null);
        req.onerror = () => reject(req.error);
      },
    );
    db.close();
    return record;
  } catch {
    return null;
  }
}

export async function clearPendingStepSync(repairId: string): Promise<void> {
  try {
    const db = await openStepDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(repairId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    // Ignore cleanup errors
  }
}
