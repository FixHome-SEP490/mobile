import apiClient from './client';

/** One change of a score: a violation, a staff adjustment or the periodic reset. */
export interface ReputationEvent {
  id: string;
  kind: 'violation' | 'adjustment' | 'reset';
  delta: number;
  pointsAfter: number;
  reason: string;
  penalty: string | null;
  createdAt: string;
}

/** Own score (GET /reputation/me), same contract as the web profile card. */
export interface MyReputation {
  points: number;
  resetsAt: string | null;
  suspendedUntil: string | null;
  locked: boolean;
  events: ReputationEvent[];
  /** The rules in force, set by the admin (PO 23/12/2026); null from an older server. */
  rules: ReputationRules | null;
}

export interface ReputationRules {
  violationPoints: number;
  resetMonths: number;
  /** Three steps: below `below` points (twice), then at or below `atMost`; `label` is the ban, e.g. "72 giờ". */
  steps: { below?: number; atMost?: number; hours: number; label: string }[];
}

function readRules(raw: unknown): ReputationRules | null {
  const r = raw as Partial<ReputationRules> | null | undefined;
  if (!r || !Array.isArray(r.steps) || r.steps.length !== 3) return null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const [a, b, c] = r.steps;
  if (n(a?.below) === null || n(b?.below) === null || n(c?.atMost) === null || [a, b, c].some((s) => typeof s?.label !== 'string')) return null;
  if (n(r.violationPoints) === null || n(r.resetMonths) === null) return null;
  return { violationPoints: r.violationPoints!, resetMonths: r.resetMonths!, steps: r.steps };
}

export const reputationApi = {
  async mine(): Promise<MyReputation> {
    const res = await apiClient.get('/reputation/me');
    const d = (res.data && typeof res.data === 'object' && 'data' in res.data ? res.data.data : res.data) as Partial<MyReputation> | null;
    const points = Number(d?.points);
    if (!d || !Number.isFinite(points)) throw new Error('Invalid reputation response');
    return {
      points,
      resetsAt: d.resetsAt ?? null,
      suspendedUntil: d.suspendedUntil ?? null,
      locked: d.locked === true,
      events: Array.isArray(d.events) ? d.events.map((e) => ({ ...e, penalty: e.penalty ?? null })) : [],
      rules: readRules((d as { rules?: unknown }).rules),
    };
  },
};
