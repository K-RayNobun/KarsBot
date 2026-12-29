import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';
import { useAuth } from './auth.jsx';

/** Run a getter, expose { data, loading, error, reload }. `fetcher` must be stable enough
 *  (deps drive re-fetching). */
export function useApi(fetcher, deps = [], { immediate = true } = {}) {
  const [state, setState] = useState({ data: null, loading: immediate, error: null });
  const [tick, setTick] = useState(0);
  const reload = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    if (!immediate) return undefined;
    let active = true;
    setState((s) => ({ ...s, loading: true, error: null }));
    Promise.resolve()
      .then(fetcher)
      .then((data) => {
        if (active) setState({ data, loading: false, error: null });
      })
      .catch((error) => {
        if (active) setState((s) => ({ data: s.data, loading: false, error }));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [...deps, tick, immediate]);

  return { ...state, reload };
}

export function useDebounce(value, delay = 350) {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const id = setTimeout(() => setDebounced(value), delay);
    return () => clearTimeout(id);
  }, [value, delay]);
  return debounced;
}

/** Re-run `callback` when a realtime push (or a mutation) asks for a refresh of `scope`. */
export function useRefreshListener(scopes, callback) {
  const saved = useRef(callback);
  saved.current = callback;
  useEffect(() => {
    const handler = (e) => {
      const scope = e.detail?.scope;
      if (scope === 'all' || scopes.includes(scope)) saved.current(scope);
    };
    window.addEventListener('kars:refresh', handler);
    return () => window.removeEventListener('kars:refresh', handler);
  }, [scopes]);
}

export function useMounted() {
  // Re-armed on (re)mount: StrictMode runs mount > cleanup > mount in
  // development, and a cleanup-only effect would leave the flag false forever,
  // freezing every form button on "pending" after a failed submit.
  const ref = useRef(true);
  useEffect(() => {
    ref.current = true;
    return () => {
      ref.current = false;
    };
  }, []);
  return ref;
}

/** State of a one-off async action: `run(fn)` resolves to { ok, data | error }, plus `pending`. */
export function useAsync() {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState(null);
  const mounted = useMounted();

  const run = useCallback(async (fn) => {
    setPending(true);
    setError(null);
    try {
      const data = await fn();
      return { ok: true, data };
    } catch (err) {
      if (mounted.current) setError(err);
      return { ok: false, error: err };
    } finally {
      if (mounted.current) setPending(false);
    }
  }, [mounted]);

  return { run, pending, error };
}

let tiersPromise = null;
/** Tier limits by tier (`GET /tiers`), cached for the whole session: { tiers, tier }. */
export function useTiers() {
  const [tiers, setTiers] = useState(null);
  const { user } = useAuth();
  useEffect(() => {
    tiersPromise = tiersPromise || api.get('/tiers', { silent: true }).then((r) => r.data).catch(() => null);
    tiersPromise.then((data) => setTiers(data || {}));
  }, []);
  return { tiers, tier: (user && tiers?.[user.tier]) || null };
}
