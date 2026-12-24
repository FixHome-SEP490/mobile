const whole = (v: unknown): number | null => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : null;
};

/** What the customer pays for a quotation: labour plus the parts the technician declared (PO 21/12/2026). */
export function quotationGrandTotal(q: { laborTotal?: unknown; partsTotal?: unknown } | null | undefined): number | null {
  const labor = whole(q?.laborTotal);
  return labor === null ? null : labor + (whole(q?.partsTotal) ?? 0);
}

/** Same for an extra-cost request. */
export function extraGrandTotal(c: { totalLaborDelta?: unknown; totalPartsDelta?: unknown } | null | undefined): number | null {
  const labor = whole(c?.totalLaborDelta);
  return labor === null ? null : labor + (whole(c?.totalPartsDelta) ?? 0);
}
