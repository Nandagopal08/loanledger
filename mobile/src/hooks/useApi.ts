import { useCallback, useEffect, useRef, useState } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { ApiError } from '../api/client';
import type { Paged } from '../api/types';

/** Load data, with refresh and error state. Reloads whenever the screen regains focus. */
export function useApi<T>(loader: () => Promise<T>, deps: unknown[] = [], opts: { reloadOnFocus?: boolean } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const first = useRef(true);
  const fn = useCallback(loader, deps); // eslint-disable-line react-hooks/exhaustive-deps

  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent' = 'initial') => {
      if (mode === 'refresh') setRefreshing(true);
      else if (mode === 'initial') setLoading(true);
      try {
        setData(await fn());
        setError(null);
      } catch (e) {
        setError(e instanceof ApiError ? e : new ApiError(0, 'UNKNOWN', (e as Error).message));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [fn],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      if (opts.reloadOnFocus !== false) void load('silent');
    }, [load, opts.reloadOnFocus]),
  );

  return { data, error, loading, refreshing, reload: () => load('initial'), refresh: () => load('refresh'), setData };
}

/** Paginated list with pull-to-refresh and infinite scroll. */
export function usePaged<T>(fetchPage: (page: number) => Promise<Paged<T> & Record<string, any>>, deps: unknown[] = []) {
  const [items, setItems] = useState<T[]>([]);
  const [meta, setMeta] = useState<Record<string, any>>({});
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<ApiError | null>(null);
  const fn = useCallback(fetchPage, deps); // eslint-disable-line react-hooks/exhaustive-deps
  const seq = useRef(0);

  const load = useCallback(
    async (mode: 'initial' | 'refresh' | 'silent') => {
      const my = ++seq.current;
      if (mode === 'initial') setLoading(true);
      if (mode === 'refresh') setRefreshing(true);
      try {
        const r = await fn(1);
        if (my !== seq.current) return;
        setItems(r.items);
        setPage(1);
        setPages(r.pages);
        setTotal(r.total);
        setMeta(r);
        setError(null);
      } catch (e) {
        if (my === seq.current) setError(e as ApiError);
      } finally {
        if (my === seq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [fn],
  );

  useEffect(() => {
    void load('initial');
  }, [load]);

  const first = useRef(true);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      void load('silent');
    }, [load]),
  );

  const loadMore = useCallback(async () => {
    if (loadingMore || loading || page >= pages) return;
    setLoadingMore(true);
    try {
      const r = await fn(page + 1);
      setItems((prev) => [...prev, ...r.items]);
      setPage(page + 1);
      setPages(r.pages);
    } catch (e) {
      setError(e as ApiError);
    } finally {
      setLoadingMore(false);
    }
  }, [fn, page, pages, loading, loadingMore]);

  return { items, meta, total, loading, loadingMore, refreshing, error, refresh: () => load('refresh'), reload: () => load('initial'), loadMore, hasMore: page < pages };
}

export function useDebounced<T>(value: T, ms = 400): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}
