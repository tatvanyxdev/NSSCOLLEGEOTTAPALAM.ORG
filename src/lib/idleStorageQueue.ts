/**
 * Idle-queued localStorage persistence helper.
 * Defers expensive JSON.stringify + localStorage.setItem calls off the UI interaction
 * path using requestIdleCallback (with setTimeout fallback) and flushes dirty keys
 * cleanly when the page is hidden or unloaded.
 */

type PendingEntry = {
  value: unknown;
  timerId: ReturnType<typeof setTimeout> | null;
  idleId: number | null;
};

const pendingWrites = new Map<string, PendingEntry>();
let listenersAttached = false;

const cancelIdleHandle = (idleId: number | null) => {
  if (idleId === null || typeof window === 'undefined') return;
  const w = window as unknown as { cancelIdleCallback?: (id: number) => void };
  if (typeof w.cancelIdleCallback === 'function') {
    w.cancelIdleCallback(idleId);
  }
};

const writeEntryNow = (key: string, value: unknown) => {
  if (typeof window === 'undefined') return;
  try {
    const serialized = typeof value === 'string' ? value : JSON.stringify(value);
    window.localStorage.setItem(key, serialized);
  } catch {
    // Ignore quota / privacy mode errors gracefully
  }
};

export const flushPendingStorageWrites = () => {
  if (pendingWrites.size === 0) return;
  pendingWrites.forEach((entry, key) => {
    if (entry.timerId !== null) clearTimeout(entry.timerId);
    cancelIdleHandle(entry.idleId);
    writeEntryNow(key, entry.value);
  });
  pendingWrites.clear();
};

export const cancelAllPendingStorageWrites = (prefix?: string) => {
  pendingWrites.forEach((entry, key) => {
    if (!prefix || key.startsWith(prefix)) {
      if (entry.timerId !== null) clearTimeout(entry.timerId);
      cancelIdleHandle(entry.idleId);
      pendingWrites.delete(key);
    }
  });
};

const ensureLifecycleFlushListeners = () => {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  const handleVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') {
      flushPendingStorageWrites();
    }
  };

  window.addEventListener('pagehide', flushPendingStorageWrites);
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }
};

/**
 * Schedules a debounced, idle-time localStorage write for `key`.
 */
export const scheduleStorageWrite = (key: string, value: unknown, delayMs = 450) => {
  if (typeof window === 'undefined') return;
  ensureLifecycleFlushListeners();

  const existing = pendingWrites.get(key);
  if (existing) {
    if (existing.timerId !== null) clearTimeout(existing.timerId);
    cancelIdleHandle(existing.idleId);
  }

  const entry: PendingEntry = {
    value,
    timerId: null,
    idleId: null
  };

  entry.timerId = setTimeout(() => {
    entry.timerId = null;
    const commit = () => {
      const latest = pendingWrites.get(key);
      if (latest !== entry) return;
      pendingWrites.delete(key);
      writeEntryNow(key, latest.value);
    };

    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
    };
    if (typeof w.requestIdleCallback === 'function') {
      entry.idleId = w.requestIdleCallback(commit, { timeout: 1200 });
    } else {
      commit();
    }
  }, delayMs);

  pendingWrites.set(key, entry);
};
