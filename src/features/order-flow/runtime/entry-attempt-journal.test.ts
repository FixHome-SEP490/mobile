import { createEntryAttemptJournal } from './entry-attempt-journal';
function storage(raw: string | null = null) { let data = raw; return { getItem: async () => data, setItem: async (_: string, value: string) => { data = value; }, value: () => data }; }
const booking = { ownerUserId: 'customer', intentId: 'intent', kind: 'booking-create' as const, createdAt: 1, baselineIds: ['old'] };
it('reserves before storage await and blocks double tap/restart without persisting payload', async () => {
  const s = storage(); const j = createEntryAttemptJournal(s); await j.restore();
  expect(await Promise.all([j.begin({ ...booking, description: 'PRIVATE', photos: ['file://face'] } as typeof booking), j.begin(booking)])).toEqual([true, false]);
  const resumed = createEntryAttemptJournal(s); await resumed.restore();
  expect(resumed.blocked('customer', 'booking-create')).toBe(true);
  expect(s.value()).not.toMatch(/PRIVATE|file:|description|photos/);
});
// PO 27/12/2026: unreadable stored locks are dropped (treated as not sent) instead of locking booking for good.
it.each(['broken', '{}', '[{"ownerUserId":"customer"}]'])('corrupt %s is discarded and the journal stays usable', async raw => {
  const s = storage(raw); const j = createEntryAttemptJournal(s); await j.restore();
  expect(j.blocked('customer', 'booking-create')).toBe(false);
  await expect(j.begin(booking)).resolves.toBe(true);
  expect(JSON.parse(s.value()!)).toHaveLength(1);
});
it('keeps valid rows next to a corrupt one', async () => {
  const s = storage(JSON.stringify([{ ownerUserId: 'customer' }, booking]));
  const j = createEntryAttemptJournal(s); await j.restore();
  expect(j.blocked('customer', 'booking-create')).toBe(true);
});
it('records exact known ID durably and leaves other user/unknown intents locked', async () => {
  const s = storage(); const j = createEntryAttemptJournal(s); await j.restore(); await j.begin(booking);
  await j.recordId('customer', 'intent', 'known');
  const resumed = createEntryAttemptJournal(s); await resumed.restore();
  expect(resumed.list('customer')[0].confirmedId).toBe('known');
  await expect(resumed.recordId('other', 'intent', 'wrong')).rejects.toThrow();
  await expect(resumed.recordId('customer', 'intent', 'different')).rejects.toThrow();
  expect(resumed.blocked('customer', 'booking-create')).toBe(true);
});
it('write failure fails closed before dispatch eligibility', async () => {
  const j = createEntryAttemptJournal({ getItem: async () => null, setItem: async () => { throw Error('disk'); } }); await j.restore();
  await expect(j.begin(booking)).rejects.toThrow(); expect(j.blocked('customer', 'booking-create')).toBe(true);
});
describe('expiry, sign-out and storage hiccups (PO 27/12/2026: no lock lives forever)', () => {
  const TTL = 15 * 60_000;
  it('an unresolved lock stops blocking once it is older than the TTL and is dropped from storage', async () => {
    let now = 1_000_000; const s = storage(); const j = createEntryAttemptJournal(s, { ttlMs: TTL, now: () => now });
    await j.restore(); await j.begin({ ...booking, createdAt: now });
    now += TTL - 1; expect(j.blocked('customer', 'booking-create')).toBe(true);
    now += 1; expect(j.blocked('customer', 'booking-create')).toBe(false);
    expect(j.list('customer')).toEqual([]);
    await expect(j.begin({ ...booking, intentId: 'again', createdAt: now })).resolves.toBe(true);
    const resumed = createEntryAttemptJournal(s, { ttlMs: TTL, now: () => now + TTL }); await resumed.restore();
    expect(resumed.blocked('customer', 'booking-create')).toBe(false);
    expect(JSON.parse(s.value()!)).toEqual([]);
  });
  it('without a TTL the lock keeps blocking (tests and fixtures keep the old behaviour)', async () => {
    const j = createEntryAttemptJournal(storage()); await j.restore(); await j.begin(booking);
    expect(j.blocked('customer', 'booking-create')).toBe(true);
  });
  it('clear() drops every lock in memory and in storage', async () => {
    const s = storage(); const j = createEntryAttemptJournal(s); await j.restore(); await j.begin(booking);
    await j.clear();
    expect(j.blocked('customer', 'booking-create')).toBe(false);
    expect(JSON.parse(s.value()!)).toEqual([]);
  });
  it('one failed write does not poison later writes; reading again releases the unsent lock', async () => {
    let fail = true; let data: string | null = null;
    const j = createEntryAttemptJournal({ getItem: async () => data, setItem: async (_: string, v: string) => { if (fail) throw Error('disk'); data = v; } });
    await j.restore();
    await expect(j.begin(booking)).rejects.toThrow();
    fail = false;
    await j.restore();
    expect(j.blocked('customer', 'booking-create')).toBe(false);
    await expect(j.begin({ ...booking, intentId: 'second' })).resolves.toBe(true);
    expect(JSON.parse(data!)).toHaveLength(1);
  });
  it('a storage read that fails can be retried', async () => {
    let fail = true;
    const j = createEntryAttemptJournal({ getItem: async () => { if (fail) throw Error('busy'); return null; }, setItem: async () => undefined });
    await expect(j.restore()).rejects.toThrow(); expect(j.blocked('customer', 'booking-create')).toBe(true);
    fail = false; await j.restore(); expect(j.blocked('customer', 'booking-create')).toBe(false);
  });
  it('a failed write while releasing a lock still releases it', async () => {
    let fail = false;
    const j = createEntryAttemptJournal({ getItem: async () => null, setItem: async () => { if (fail) throw Error('disk'); } });
    await j.restore(); await j.begin(booking); fail = true;
    await expect(j.resolve('customer', 'intent')).resolves.toBeUndefined();
    expect(j.blocked('customer', 'booking-create')).toBe(false);
  });
});
