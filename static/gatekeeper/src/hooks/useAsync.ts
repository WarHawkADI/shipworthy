import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

export interface AsyncState<T> {
  data: T | undefined;
  error: unknown;
  loading: boolean;
  reload: () => Promise<void>;
  setData: (value: T | undefined) => void;
}

interface Tagged<T> {
  token: object;
  value: T;
}

/** Run an async loader when its dependencies change, ignoring results from stale runs. */
export function useAsync<T>(loader: () => Promise<T>, deps: unknown[]): AsyncState<T> {
  // A render-local token never mutates shared refs, so an abandoned concurrent
  // render cannot invalidate the currently committed request.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const token = useMemo(() => ({}), deps);
  const [result, setResult] = useState<Tagged<T> | undefined>();
  const [failure, setFailure] = useState<Tagged<unknown> | undefined>();
  const [loading, setLoading] = useState(true);
  const runId = useRef(0);
  const loaderRef = useRef(loader);
  useLayoutEffect(() => {
    loaderRef.current = loader;
  }, [loader]);

  const reload = useCallback(async () => {
    const id = ++runId.current;
    setLoading(true);
    setFailure(undefined);
    try {
      const value = await loaderRef.current();
      if (id === runId.current) {
        setResult({ token, value });
      }
    } catch (e) {
      if (id === runId.current) {
        setFailure({ token, value: e });
      }
    } finally {
      if (id === runId.current) setLoading(false);
    }
  }, [token]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const setCurrentData = useCallback((value: T | undefined) => {
    setResult(value === undefined ? undefined : { token, value });
  }, [token]);

  return {
    data: result?.token === token ? result.value : undefined,
    error: failure?.token === token ? failure.value : undefined,
    loading: result?.token === token || failure?.token === token ? loading : true,
    reload,
    setData: setCurrentData,
  };
}
