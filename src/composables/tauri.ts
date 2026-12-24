/**
 * The one place the frontend reaches Tauri: `invoke` for a command, and the
 * listener each bridge (`useMidi`, `useLink`) keeps on the events Rust pushes.
 */

import { onScopeDispose } from "vue";

/** True when running inside the Tauri shell (rather than a plain browser tab). */
export const isTauri = (): boolean => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The Tauri API is imported lazily so browser-only dev doesn't hard-crash. */
export async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  const api = await import("@tauri-apps/api/core");
  return api.invoke<T>(command, args);
}

/**
 * A listener on one of Rust's events, registered the first time it is asked
 * for and kept until the scope that made it goes.
 *
 * Returns the asking: it resolves true once the listener is up, so a caller
 * can wait for it before telling Rust to start sending. Every asking shares
 * the one registration — two asked for at once used to register two, and
 * every message then arrived twice — and one that failed is tried again by
 * the next. A scope may close while `listen` is still on its way: the late
 * listener is removed as it arrives, nothing is delivered after the scope has
 * gone, and the asking resolves false.
 */
export function useNativeEvent<T>(name: string, receive: (value: T) => void): () => Promise<boolean> {
  let pending: Promise<boolean> | undefined;
  let stop: (() => void) | undefined;
  let disposed = false;

  onScopeDispose(() => {
    disposed = true;
    stop?.();
  });

  async function subscribe(): Promise<boolean> {
    const { listen } = await import("@tauri-apps/api/event");
    if (disposed) return false;
    stop = await listen<T>(name, ({ payload }) => {
      if (!disposed) receive(payload);
    });
    if (disposed) stop();
    return !disposed;
  }

  return () => {
    if (disposed) return Promise.resolve(false);
    return (pending ??= subscribe().catch((error) => {
      pending = undefined;
      throw error;
    }));
  };
}
