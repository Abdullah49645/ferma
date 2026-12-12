import { invoke } from '@forge/bridge';
import { useEffect, useState } from 'react';

export type Loadable<T> =
  | { state: 'loading' }
  | { state: 'error'; message: string; retry: () => void }
  | { state: 'ready'; data: T };

export function useInvoke<T>(fn: string, reloadKey: unknown = 0): Loadable<T> {
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<Loadable<T>>({ state: 'loading' });
  useEffect(() => {
    let live = true;
    setResult({ state: 'loading' });
    invoke<T>(fn)
      .then((data) => live && setResult({ state: 'ready', data: data as T }))
      .catch((e: unknown) =>
        live && setResult({ state: 'error', message: String(e), retry: () => setAttempt((n) => n + 1) }),
      );
    return () => {
      live = false;
    };
  }, [fn, attempt, reloadKey]);
  return result;
}
