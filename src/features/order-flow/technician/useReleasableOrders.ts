import { useCallback, useEffect, useState } from 'react';
import { ordersApi } from '../../../api/orders.api';
import { loadReleasable, type ReleasableJob } from '../../../screens/technician/technician-overrun-release';

/**
 * The technician's upcoming orders that can be reported late while the current job overruns
 * (same rule and API as the "Không kịp tới" tab). A failed read keeps what was read before and says so (`failed`),
 * so a page never tells the technician "no next order" when it simply could not ask.
 *
 * Devices of a visit are included: `nextJobsFor` turns them into one row per visit.
 * Only the orders still waiting for the technician are asked for, and the answer is shared: the row in the
 * order hub and the report page it opens read the same list, so the page opens at once with what the hub already has.
 */
const WAITING = ['accepted', 'en_route'];
const FRESH_MS = 20_000;
interface Found { items: ReleasableJob[]; failed: number }
let shared: { owner: string; at: number; items: ReleasableJob[] } | null = null;
let inflight: { owner: string; promise: Promise<Found> } | null = null;

async function fetchReleasable(owner: string, force: boolean): Promise<Found> {
  if (!force && inflight?.owner === owner) return inflight.promise;
  const promise = ordersApi.getTechnicianJobs({ statuses: WAITING })
    .then((jobs) => loadReleasable(jobs, ordersApi.overrunReleaseStatus))
    .then((found) => {
      // A partly failed read is not shared as fresh: the next reader asks again.
      if (!found.failed) shared = { owner, at: Date.now(), items: found.items };
      return found;
    })
    .finally(() => { if (inflight?.promise === promise) inflight = null; });
  inflight = { owner, promise };
  return promise;
}

export function useReleasableOrders(owner: string | undefined, enabled = true) {
  const cached = shared && shared.owner === owner ? shared : null;
  const [items, setItems] = useState<ReleasableJob[]>(cached?.items ?? []);
  const [loading, setLoading] = useState(!cached);
  const [failed, setFailed] = useState(false);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !owner) return;
    const fresh = shared?.owner === owner && Date.now() - shared.at < FRESH_MS;
    // Fresh and not asked to reload: what the hub already read is the answer, nothing to fetch.
    if (fresh && tick === 0) return;
    let live = true;
    fetchReleasable(owner, tick > 0)
      .then((found) => {
        if (!live) return;
        setItems(found.items);
        setFailed(found.failed > 0);
      })
      .catch(() => { if (live) setFailed(true); })
      .finally(() => { if (live) setLoading(false); });
    return () => { live = false; };
  }, [enabled, owner, tick]);

  const reload = useCallback(() => setTick((n) => n + 1), []);
  return { items, loading, failed, reload };
}

/** For tests and sign-out: forget what was read. */
export function forgetReleasableOrders(): void { shared = null; inflight = null; }
