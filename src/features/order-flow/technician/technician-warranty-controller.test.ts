import { createTechnicianWarrantyController } from './technician-warranty-controller';
import { createEntryAttemptJournal } from '../runtime/entry-attempt-journal';
import { ids, m7Fixture, assignedClaim, visitRow, deferred } from '../aftercare/m7-fixtures.test-utils';
jest.mock('../../../api/client', () => ({ __esModule: true, default: {} }));
function setup() {
  const f = m7Fixture('technician'); let owner = { userId: ids.tech, role: 'technician' as const, sessionGeneration: 1 }, row: ReturnType<typeof assignedClaim> | null = assignedClaim();
  const transport = { findMine: jest.fn(async (_id: string, _current: () => boolean) => row), listMine: jest.fn(async (_query: unknown) => ({ data: row ? [row] : [], meta: { page: 1, pageSize: 100, total: row ? 1 : 0 } })),
    command: jest.fn(async (_id: string, op: string, _dto: unknown, _refs: readonly string[]) => {
      if (!row) throw Error('missing');
      if (op === 'accept') { row.status = 'accepted'; row.visit = visitRow(); }
      if (op === 'check-in') { row.visit!.status = 'checked_in'; row.visit!.checkedInAt = '2026-10-14T01:00:00Z'; }
      if (op === 'propose') { row.status = 'inspected'; row.visit!.status = 'inspected'; row.visit!.proposedResult = 'covered_workmanship'; }
      if (op === 'complete') { row.status = 'awaiting_customer'; row.awaitingPrompt = 'completion'; row.visit!.status = 'completed'; row.visit!.completedAt = '2026-10-14T02:00:00Z'; }
      return row;
    }) };
  const deps = { journal: f.entry, getOwner: () => owner, isActive: () => true, transport, newIntentId: f.runtime.newIntentId };
  const c = createTechnicianWarrantyController(deps); c.selectClaim(ids.claim);
  return { ...f, c, deps, transport, row: () => row, remove: () => { row = null; }, renew: () => { owner = { ...owner, sessionGeneration: 2 }; } };
}
it('separate assigned warranty accepts despite unrelated original repair assignment, check-in changes visit only', async () => {
  const f = setup(); f.server.order.technician.id = ids.customer;
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation(); expect(f.row()!.status).toBe('accepted'); expect(f.c.getState().task).toBe('TW03'); expect(f.c.getState().phase).toBe('resolved'); expect(f.c.availableCommands()).toContain('check-in');
  await f.c.prepare('check-in', {}); await f.c.submitConfirmation(); expect(f.transport.command).toHaveBeenLastCalledWith(ids.claim, 'check-in', {}, ['existing-ref']);
  expect(f.row()!.status).toBe('accepted'); expect(f.row()!.visit!.status).toBe('checked_in'); expect(f.c.getState().task).toBe('TW04'); expect(f.reads).toEqual([]);
});
it('proposal requires checked-in visit, not_covered existing evidence; completion requires actual manager IN_PROGRESS', async () => {
  const f = setup(); await f.c.prepare('propose', { result: 'covered_workmanship', findings: 'Kiểm tra lỗi thực tế' }); await f.c.submitConfirmation(); expect(f.transport.command).not.toHaveBeenCalled();
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation(); await f.c.prepare('check-in', {}); await f.c.submitConfirmation();
  await f.c.prepare('propose', { result: 'not_covered', notCoveredReasonCode: 'expired', findings: 'Kiểm tra lỗi thực tế', evidenceRefs: [] }); await f.c.submitConfirmation(); expect(f.transport.command).toHaveBeenCalledTimes(2);
  await f.c.prepare('propose', { result: 'covered_workmanship', findings: 'Kiểm tra lỗi thực tế' }); await f.c.submitConfirmation(); expect(f.row()!.status).toBe('inspected');
  await f.c.prepare('complete', { notes: 'Đã xử lý lỗi thực tế' }); await f.c.submitConfirmation(); expect(f.transport.command).toHaveBeenCalledTimes(3);
  f.row()!.status = 'in_progress'; await f.c.prepare('complete', { notes: 'Đã xử lý lỗi thực tế' }); await f.c.submitConfirmation(); expect(f.c.getState()).toMatchObject({ phase: 'resolved', task: 'TW06' }); expect(f.row()!.status).toBe('awaiting_customer');
});
it('a lost response whose claim then disappears from mine cannot prove the outcome', async () => {
  const other = setup(); other.transport.command.mockImplementation(async () => { other.remove(); throw Error('timeout'); });
  await other.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await other.c.submitConfirmation();
  const c = createTechnicianWarrantyController({ ...other.deps, journal: createEntryAttemptJournal(other.storage) }); c.selectClaim(ids.claim); await c.verify();
  expect(c.getState().phase).toBe('unknown'); await c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await c.submitConfirmation(); expect(other.transport.command).toHaveBeenCalledTimes(1);
});
it('GET403 and foreign assignment purge claim contact/URLs, reject stale in-flight read, no original-order fallback', async () => {
  const f = setup(); await f.c.refreshClaim(); expect(JSON.stringify(f.c.getState())).toContain('Địa chỉ mẫu');
  f.transport.findMine.mockRejectedValue({ response: { status: 403 } }); await f.c.refreshClaim(); expect(JSON.stringify(f.c.getState())).not.toContain('Địa chỉ mẫu'); expect(f.c.getState().access).toBe('revoked');
  const other = setup(), gate = deferred<ReturnType<typeof assignedClaim> | null>(); other.transport.findMine.mockImplementation(() => gate.promise);
  const pending = other.c.refreshClaim(); other.c.selectClaim(ids.coverage); gate.resolve(assignedClaim()); await pending; expect(JSON.stringify(other.c.getState())).not.toContain('Địa chỉ mẫu'); expect(other.reads).toEqual([]);
});
it.each(['cancel', 'renew', 'visit', 'owner'])('warranty captured %s changes during marker storage, no command', async action => {
  const f = setup(); await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); const gate = deferred<void>(); f.storageGate(() => gate.promise);
  const pending = f.c.submitConfirmation(); await Promise.resolve(); await Promise.resolve();
  if (action === 'cancel') f.c.cancelConfirmation(); if (action === 'renew') f.renew();
  const claim = f.c.getState().claim;
  if (claim.status === 'ready' && claim.data) { if (action === 'visit') claim.data.status = 'accepted'; if (action === 'owner') claim.data.technician = null; }
  gate.resolve(); await pending; expect(f.transport.command).not.toHaveBeenCalled(); if (action === 'cancel') expect(f.c.getState().phase).toBe('failed-known');
});
it('cold check-in recovery binds exact visit ID and never routes foreign journal operations', async () => {
  const f = setup(); await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation(); f.transport.command.mockRejectedValue(Error('timeout')); await f.c.prepare('check-in', {}); await f.c.submitConfirmation();
  f.row()!.visit!.status = 'checked_in'; f.row()!.visit!.checkedInAt = '2026-10-14T01:00:00Z';
  const c = createTechnicianWarrantyController({ ...f.deps, journal: createEntryAttemptJournal(f.storage) }); c.selectClaim(ids.claim); await c.verify(); expect(c.getState().phase).toBe('resolved'); expect(f.transport.command).toHaveBeenCalledTimes(2);
});
it('allocation throw is known unsent and releases busy for explicit confirmation retry', async () => {
  const f = setup(), allocate = jest.fn().mockImplementationOnce(() => { throw Error('allocation'); }).mockReturnValue('retry-warranty');
  const c = createTechnicianWarrantyController({ ...f.deps, newIntentId: allocate }); c.selectClaim(ids.claim);
  await c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await c.submitConfirmation(); expect(c.getState().phase).toBe('failed-known'); expect(f.transport.command).not.toHaveBeenCalled();
  await c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await c.submitConfirmation(); expect(f.transport.command).toHaveBeenCalledTimes(1);
});
it('lost accept cannot identify an older visit as the new accepted visit; manager state exposes only complete', async () => {
  const f = setup(); f.row()!.visit = { ...visitRow(), status: 'cancelled' }; f.transport.command.mockRejectedValue(Error('timeout'));
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation(); f.row()!.status = 'accepted'; f.row()!.visit!.status = 'scheduled'; await f.c.verify(); expect(f.c.getState().phase).toBe('unknown');
  f.row()!.visit!.id = ids.review; await f.c.verify(); expect(f.c.getState().phase).toBe('resolved');
  f.row()!.status = 'in_progress'; f.row()!.visit!.status = 'inspected'; await f.c.refreshClaim(); expect(f.c.availableCommands()).toEqual(['complete']);
});
it('notifies after a refresh so the screen sees commands once busy is cleared', async () => {
  const f = setup(); let seen: string[] = []; f.c.subscribe(() => { seen = f.c.availableCommands(); });
  await f.c.restoredMarkers(); await f.c.refreshClaim(); expect(seen).toContain('accept');
});

it('releases a stale propose lock the server never applied so it can be sent again', async () => {
  const f = setup(); await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation(); await f.c.prepare('check-in', {}); await f.c.submitConfirmation();
  f.transport.command.mockRejectedValue(Error('400')); await f.c.prepare('propose', { result: 'covered_workmanship', findings: 'Kiểm tra lỗi thực tế' }); await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('unknown');
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 10 * 60_000);
  await f.c.verify(); now.mockRestore();
  expect(f.c.getState().phase).toBe('resolved'); expect(f.c.availableCommands()).toContain('propose');
});

it('walks through the proofRequired task chain TW02b -> TW03 -> TW03b -> TW03c -> TW04 -> TW05 -> TW06', async () => {
  const f = setup();
  const baseProof = () => ({
    proofRequired: true, enRouteAt: null as string | null, departAvailableAt: null,
    arrivalVerifiedAt: null as string | null, arrivalResult: null as 'on_site' | 'too_far' | 'poor_accuracy' | null, distanceMeters: null as number | null,
    faceStatus: null as 'pending' | 'approved' | 'rejected' | null, faceClearedAt: null as string | null,
    beforeCount: 0, afterCount: 0, completeDistanceMeters: null,
  });
  f.row()!.status = 'accepted';
  f.row()!.visit = { ...visitRow(), proof: baseProof() };
  await f.c.restoredMarkers();
  await f.c.refreshClaim();
  expect(f.c.getState().task).toBe('TW02b');
  expect(f.c.availableCommands()).toEqual(['en-route']);

  f.transport.command.mockImplementationOnce(async () => {
    f.row()!.visit!.proof!.enRouteAt = '2026-11-28T08:00:00.000Z';
    return f.row()!;
  });
  await f.c.depart();
  expect(f.c.getState().task).toBe('TW03');
  expect(f.c.availableCommands()).toEqual(['check-in']);

  // Server rejects GPS as too_far -> stays on TW03 and leaves check-in retryable
  f.transport.command.mockImplementationOnce(async () => {
    f.row()!.visit!.proof!.arrivalResult = 'too_far';
    f.row()!.visit!.proof!.distanceMeters = 450;
    return f.row()!;
  });
  await f.c.prepare('check-in', { lat: 10.77, lng: 106.7, accuracyMeters: 12 });
  await f.c.submitConfirmation();
  expect(f.c.getState().task).toBe('TW03');
  expect(f.c.getState().phase).toBe('idle');
  expect(f.c.availableCommands()).toEqual(['check-in']);

  // GPS succeeds -> moves to TW03b face verification
  f.transport.command.mockImplementationOnce(async () => {
    f.row()!.visit!.proof!.arrivalResult = 'on_site';
    f.row()!.visit!.proof!.arrivalVerifiedAt = '2026-11-28T08:15:00.000Z';
    return f.row()!;
  });
  await f.c.prepare('check-in', { lat: 10.77, lng: 106.7, accuracyMeters: 10 });
  await f.c.submitConfirmation();
  expect(f.c.getState().task).toBe('TW03b');

  // Face clears & visit becomes checked_in -> moves to TW03c until beforeCount >= 1
  f.row()!.visit!.status = 'checked_in';
  f.row()!.visit!.checkedInAt = '2026-11-28T08:16:00.000Z';
  f.row()!.visit!.proof!.faceClearedAt = '2026-11-28T08:16:00.000Z';
  await f.c.refreshClaim();
  expect(f.c.getState().task).toBe('TW03c');
  expect(f.c.availableCommands()).toEqual([]);

  // Before photo uploaded -> unlocks TW04 propose
  f.row()!.visit!.proof!.beforeCount = 1;
  await f.c.refreshClaim();
  expect(f.c.getState().task).toBe('TW04');
  expect(f.c.availableCommands()).toEqual(['propose']);

  // In progress requires afterCount >= 1 before complete is allowed
  f.row()!.status = 'in_progress';
  f.row()!.visit!.status = 'inspected';
  await f.c.refreshClaim();
  expect(f.c.getState().task).toBe('TW05');
  expect(f.c.availableCommands()).toEqual([]);
  f.row()!.visit!.proof!.afterCount = 1;
  await f.c.refreshClaim();
  expect(f.c.availableCommands()).toEqual(['complete']);
});

it('queues concurrent refreshClaim reads and reports stale confirmation instead of returning silently', async () => {
  const f = setup();
  f.row()!.status = 'accepted';
  f.row()!.visit = { ...visitRow(), status: 'checked_in', proof: { proofRequired: true, enRouteAt: 'x', departAvailableAt: null, arrivalVerifiedAt: 'x', arrivalResult: 'on_site', distanceMeters: 10, faceStatus: 'approved', faceClearedAt: 'x', beforeCount: 0, afterCount: 0, completeDistanceMeters: null } };
  await f.c.refreshClaim();

  let releaseFirst!: () => void;
  f.transport.findMine
    .mockImplementationOnce(() => new Promise(resolve => { releaseFirst = () => resolve(f.row()); }))
    .mockImplementationOnce(async () => {
      f.row()!.visit!.proof!.beforeCount = 1;
      return f.row();
    });
  const firstRead = f.c.refreshClaim();
  const secondRead = f.c.refreshClaim();
  releaseFirst();
  await Promise.all([firstRead, secondRead]);
  expect(f.c.getState().task).toBe('TW04');

  await f.c.prepare('propose', { result: 'covered_workmanship', findings: 'Kiểm tra thực tế xong' });
  const stale = f.c.getState().claim;
  if (stale.status === 'ready' && stale.data) stale.data.status = 'inspected';
  await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('failed-known');
  expect(f.c.getState().message).toContain('Thông tin bảo hành vừa thay đổi');
});
it('a command the server refuses with 409 shows the reason and does not lock the claim', async () => {
  const f = setup(); f.transport.command.mockRejectedValueOnce({ response: { status: 409, data: { message: 'Yêu cầu bảo hành đã được xử lý.' } } });
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('failed-known'); expect(f.c.getState().message).toContain('đã được xử lý');
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); expect(f.c.getState().phase).toBe('confirming');
});

it('night 27/12: a lost accept the server never applied is released after the wait, so "Nhận" works again', async () => {
  const f = setup(); f.transport.command.mockRejectedValueOnce(Error('timeout'));
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation();
  expect(f.c.getState().phase).toBe('unknown');
  // Right away the request may still land: stay locked.
  await f.c.verify(); expect(f.c.getState().phase).toBe('unknown');
  const now = jest.spyOn(Date, 'now').mockReturnValue(Date.now() + 3 * 60_000);
  await f.c.verify(); now.mockRestore();
  expect(f.c.getState().phase).toBe('resolved'); expect(f.c.availableCommands()).toContain('accept');
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation();
  expect(f.row()!.status).toBe('accepted');
});

it('night 27/12: a lost accept that did land is confirmed, not released', async () => {
  const f = setup();
  f.transport.command.mockImplementationOnce(async () => { f.row()!.status = 'accepted'; f.row()!.visit = visitRow(); throw Error('timeout'); });
  await f.c.prepare('accept', { scheduledAt: '2099-01-01T02:00:00.000Z' }); await f.c.submitConfirmation();
  // The re-read finds the new visit: confirmed at once, the accept is not offered again.
  expect(f.c.getState().phase).toBe('resolved'); expect(f.c.availableCommands()).not.toContain('accept');
  expect(f.transport.command).toHaveBeenCalledTimes(1);
});

describe('night 27/12: a refused depart says why in Vietnamese', () => {
  async function ready() {
    const f = setup(); f.row()!.status = 'accepted';
    f.row()!.visit = { ...visitRow(), proof: { proofRequired: true, enRouteAt: null, departAvailableAt: null, arrivalVerifiedAt: null, arrivalResult: null, distanceMeters: null, faceStatus: null, faceClearedAt: null, beforeCount: 0, afterCount: 0, completeDistanceMeters: null } };
    await f.c.restoredMarkers(); await f.c.refreshClaim();
    return f;
  }
  it('shows the server reason it sends in error.message', async () => {
    const f = await ready();
    f.transport.command.mockRejectedValueOnce({ response: { status: 409, data: { error: { code: 'CONFLICT', message: 'Chưa tới giờ xuất phát cho lịch bảo hành này.' } } } });
    await f.c.depart();
    expect(f.c.getState().message).toBe('Chưa tới giờ xuất phát cho lịch bảo hành này.');
    expect(f.c.availableCommands()).toEqual(['en-route']);
  });
  it('never shows an English server sentence or a lost answer as text', async () => {
    const f = await ready();
    f.transport.command.mockRejectedValueOnce({ response: { status: 403, data: { error: { code: 'FORBIDDEN', message: 'Forbidden resource' } } } });
    await f.c.depart();
    expect(f.c.getState().message).toBe('Chưa thể bắt đầu di chuyển lúc này. Vui lòng thử lại.');
    f.transport.command.mockRejectedValueOnce(new Error('Network Error'));
    await f.c.depart();
    expect(f.c.getState().message).toBe('Chưa thể bắt đầu di chuyển lúc này. Vui lòng thử lại.');
  });
});
