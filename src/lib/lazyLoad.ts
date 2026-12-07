import React, { lazy } from 'react';

const CHUNK_RELOAD_KEY = 'nss_chunk_reload_at';
const RELOAD_COOLDOWN_MS = 15000;

export function isDynamicImportError(error: unknown): boolean {
  const msg = String((error as any)?.message || error || '').toLowerCase();
  const name = String((error as any)?.name || '').toLowerCase();
  return (
    name === 'chunkloaderror' ||
    msg.includes('dynamically imported module') ||
    msg.includes('importing a module script failed') ||
    msg.includes('loading chunk') ||
    msg.includes('loading css chunk') ||
    msg.includes('failed to fetch')
  );
}

export async function importWithRetry<T>(
  loader: () => Promise<T>,
  maxRetries = 3
): Promise<T> {
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const mod = await loader();
      if (typeof window !== 'undefined') {
        try {
          sessionStorage.removeItem(CHUNK_RELOAD_KEY);
        } catch {
          // ignore storage access issues
        }
      }
      return mod;
    } catch (err) {
      lastError = err;
      if (!isDynamicImportError(err) || attempt === maxRetries) {
        break;
      }
      const delayMs = 250 * Math.pow(2, attempt);
      await new Promise(resolve => setTimeout(resolve, delayMs));
    }
  }

  // Final single-shot recovery reload if stale chunk / dev-server restart occurred
  if (typeof window !== 'undefined' && isDynamicImportError(lastError)) {
    try {
      const lastReload = Number(sessionStorage.getItem(CHUNK_RELOAD_KEY) || '0');
      const now = Date.now();
      if (!lastReload || now - lastReload > RELOAD_COOLDOWN_MS) {
        sessionStorage.setItem(CHUNK_RELOAD_KEY, String(now));
        window.location.reload();
        return new Promise<T>(() => {
          // Keep Suspense pending while browser reloads
        });
      }
    } catch {
      // ignore storage errors and fall through to ErrorBoundary
    }
  }

  throw lastError;
}

export function lazyNamed<P extends object>(
  loader: () => Promise<Record<string, React.ComponentType<any>>>,
  exportName: string
): React.LazyExoticComponent<React.ComponentType<P>> {
  return lazy(() =>
    importWithRetry(loader).then(mod => {
      const Component = mod?.[exportName];
      if (!Component) {
        throw new Error(`Export "${exportName}" not found in dynamically imported module.`);
      }
      return { default: Component as React.ComponentType<P> };
    })
  );
}
