import { useCallback, useEffect, useRef, useState } from 'react';
import { technicianWarrantyApi, type TechnicianWarrantyClaim } from '../api/technician-warranty.api';
import { listsNeedRead } from '../services/live-kinds';
import { useLiveRefresh } from './useLiveRefresh';
import { onSessionEnd } from '../services/session-cleanup';

export const WARRANTY_PAGE_SIZE = 20;

/** The last first page per filter: leaving the warranty list (switching mode in the Jobs tab) and coming back shows it at once and reads again quietly. */
const firstPages = new Map<string, { items: TechnicianWarrantyClaim[]; total: number }>();
// Night 27/12: the cached rows (customer names, addresses) belong to the technician who read them; another account on the same phone starts empty.
onSessionEnd(() => firstPages.clear());
/** Kept without the phone number: whether the technician may still see it is for the next read to say. */
const withoutPhone = (row: TechnicianWarrantyClaim): TechnicianWarrantyClaim => ({ ...row, order: { ...row.order, customerPhone: '' } });

/**
 * The warranty claims assigned to the technician, page by page, like the web "Bảo hành" page. `status` narrows the
 * list on the server (the invitations are the claims still `submitted`). A newer read always wins over a slower one.
 */
export function useWarrantyClaims(status?: string, enabled = true) {
  const cached = firstPages.get(status ?? '');
  const [items, setItems] = useState<TechnicianWarrantyClaim[]>(cached?.items ?? []);
  const [total, setTotal] = useState(cached?.total ?? 0);
  const [loading, setLoading] = useState(enabled && !cached);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState(false);
  const sequence = useRef(0);
  const page = useRef(1);
  // A read that already put rows on screen is refreshed quietly: the full-page loader is for the very first read of a list only.
  const hasRows = useRef(!!cached);
  useEffect(() => { hasRows.current = firstPages.has(status ?? ''); }, [status]);

  const read = useCallback(async (next: number, replace: boolean) => {
    const mine = ++sequence.current;
    try {
      const result = await technicianWarrantyApi.listMine({ page: next, pageSize: WARRANTY_PAGE_SIZE, ...(status ? { status } : {}) });
      if (mine !== sequence.current) return;
      page.current = next;
      hasRows.current = true;
      setItems(current => (replace ? result.data : [...current.filter(old => !result.data.some(row => row.id === old.id)), ...result.data]));
      setTotal(result.meta.total);
      if (next === 1) firstPages.set(status ?? '', { items: result.data.map(withoutPhone), total: result.meta.total });
      setError(false);
    } catch {
      if (mine === sequence.current) setError(true);
    }
  }, [status]);

  const load = useCallback(async () => {
    if (!hasRows.current) setLoading(true);
    await read(1, true);
    setLoading(false);
  }, [read]);
  const refresh = useCallback(async () => {
    setRefreshing(true);
    await read(1, true);
    setRefreshing(false);
  }, [read]);
  const loadMore = useCallback(async () => {
    if (loadingMore || loading || items.length >= total) return;
    setLoadingMore(true);
    await read(page.current + 1, false);
    setLoadingMore(false);
  }, [items.length, loading, loadingMore, read, total]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- the read is the effect
  useEffect(() => { if (enabled) void load(); }, [enabled, load]);
  useLiveRefresh(['order:updated'], (batch) => { if (enabled && listsNeedRead(batch)) void read(1, true); }, undefined, { pollMs: 60_000 });

  return { items, total, loading, refreshing, loadingMore, error, load, refresh, loadMore };
}
