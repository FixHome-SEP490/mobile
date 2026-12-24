import { useCallback, useEffect, useState } from 'react';
import { cancelPreviewLocks, cancelPreviewToken, fetchCancelPreview, type CancelPreview } from '../../../api/cancel-preview.api';

/**
 * L02: the cancel preview behind the cancel screen of one order. It is read when the screen opens, again whenever the order
 * changes (`version`) and again after a confirm the server refused as stale (`stale.count` grows). A failed read leaves the
 * screen as it was without previews, except after a stale confirm: then nothing is sent until the preview was read again.
 */
export function useCancelPreview(orderId: string | null, version: string | null, stale: { count: number; token: string | null }) {
  const [known, setKnown] = useState(version);
  if (version && version !== known) setKnown(version); // a refresh in progress has no version: keep the last one
  const [attempt, setAttempt] = useState(0);
  const key = orderId && known ? JSON.stringify([orderId, known, stale.count, attempt]) : null;
  const [answer, setAnswer] = useState<{ key: string; preview: CancelPreview | null } | null>(null);
  useEffect(() => {
    if (!key || !orderId) return;
    let live = true;
    void fetchCancelPreview('order', orderId).then((preview) => { if (live) setAnswer({ key, preview }); });
    return () => { live = false; };
  }, [key, orderId]);
  const loading = !!key && answer?.key !== key;
  const preview = key && answer?.key === key ? answer.preview : null;
  const afterStale = stale.token !== null;
  const reloadFailed = afterStale && !loading && !preview;
  return {
    loading, preview, reloadFailed,
    locked: cancelPreviewLocks(preview, afterStale),
    token: cancelPreviewToken(preview),
    staleNotice: !afterStale || loading ? null : reloadFailed ? 'reload_failed' as const : preview?.previewToken === stale.token ? 'unchanged' as const : 'changed' as const,
    retry: useCallback(() => setAttempt((n) => n + 1), []),
  };
}
