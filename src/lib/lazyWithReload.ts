import { lazy, type ComponentType } from 'react';

const RELOAD_FLAG = 'breathewise:chunk-reload';

/**
 * React.lazy with recovery from stale deployments: after a new deploy, an open tab may request
 * code-split chunks that no longer exist. Retry once, then reload the page once to pick up the
 * new build (guarded so it can never loop).
 */
// biome-ignore lint/suspicious/noExplicitAny: mirrors React.lazy's own signature (`T extends ComponentType<any>`); narrower types reject class components
export function lazyWithReload<T extends ComponentType<any>>(factory: () => Promise<{ default: T }>) {
  return lazy(async () => {
    try {
      const mod = await factory();
      try {
        sessionStorage.removeItem(RELOAD_FLAG);
      } catch {
        // storage unavailable
      }
      return mod;
    } catch (firstError) {
      try {
        return await factory();
      } catch {
        let alreadyReloaded = false;
        try {
          alreadyReloaded = sessionStorage.getItem(RELOAD_FLAG) === '1';
          if (!alreadyReloaded) sessionStorage.setItem(RELOAD_FLAG, '1');
        } catch {
          alreadyReloaded = true; // can't guard against loops, so don't reload
        }
        if (!alreadyReloaded) {
          window.location.reload();
          return new Promise<never>(() => undefined); // keep the fallback visible while reloading
        }
        throw firstError instanceof Error
          ? new Error(`This part of the app could not be loaded (${firstError.message}). Check your connection and reload.`)
          : firstError;
      }
    }
  });
}
