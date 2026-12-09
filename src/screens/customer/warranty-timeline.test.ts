import { claimPayload, normalizeClaim } from '../../features/order-flow/aftercare/aftercare-contracts';
import type { WarrantyClaimView } from '../../api/orders.api';
import { chosenSessionLabel, warrantyTimelineSteps } from './warranty-timeline';

const claim = (overrides: Partial<WarrantyClaimView> = {}): WarrantyClaimView => ({
  id: 'c1', serviceOrderId: 'o1', warrantyCoverageId: 'w1', status: 'accepted', description: 'Vòi nước lại rò rỉ',
  evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null, resolutionNotes: null,
  submittedAt: '2030-01-01T08:00:00.000Z', resolvedAt: null, technician: null,
  preferredDate: '2030-01-05', preferredSlot: 'afternoon', ...overrides,
});

describe('warranty timeline', () => {
  it('walks the same chain as the technician and marks the first open step as current', () => {
    const steps = warrantyTimelineSteps(claim({ proof: { enRouteAt: '2030-01-05T06:00:00.000Z', arrivedAt: null, distanceMeters: null, faceVerified: false, beforePhotos: [], afterPhotos: [] } }));
    expect(steps.map(s => s.key)).toEqual(['submitted', 'accepted', 'en-route', 'arrived', 'before', 'conclusion', 'approval', 'after', 'done']);
    expect(steps.filter(s => s.done).map(s => s.key)).toEqual(['submitted', 'accepted', 'en-route']);
    expect(steps.find(s => s.current)?.key).toBe('arrived');
  });

  it('says accepted, not on the way, while the technician has not set out', () => {
    const steps = warrantyTimelineSteps(claim({ proof: { enRouteAt: null, arrivedAt: null, distanceMeters: null, faceVerified: false, beforePhotos: [], afterPhotos: [] } }));
    expect(steps.find(s => s.current)?.key).toBe('accepted');
    expect(steps.find(s => s.key === 'accepted')?.done).toBe(true);
  });

  it('shows a claim waiting for the technician as only submitted', () => {
    const waiting = warrantyTimelineSteps(claim({ status: 'inspected', inspection: { result: 'covered_workmanship' } as never, proof: { enRouteAt: 'x', arrivedAt: 'x', distanceMeters: null, faceVerified: true, beforePhotos: ['b'], afterPhotos: [] } }));
    expect(waiting.find(s => s.current)?.key).toBe('approval');
    const steps = warrantyTimelineSteps(claim({ status: 'submitted' }));
    expect(steps.filter(s => s.done).map(s => s.key)).toEqual(['submitted']);
    expect(steps.find(s => s.current)?.key).toBe('accepted');
    expect(steps.find(s => s.current)?.label).toBe('Chờ kỹ thuật viên nhận lịch hẹn');
  });

  it('names the session the customer chose, and nothing for older claims', () => {
    expect(chosenSessionLabel(claim())).toBe('13:00 - 18:00, 05/01/2030');
    expect(chosenSessionLabel(claim({ preferredDate: null, preferredSlot: null }))).toBe('');
  });
});

describe('claim payload with the chosen session', () => {
  const coverage = '11111111-1111-4111-8111-111111111111';
  it('carries the session to the server and refuses a malformed one', () => {
    expect(claimPayload({ description: 'Vòi nước lại rò rỉ sau ba ngày', preferredDate: '2030-01-05', preferredSlot: 'morning' }, [])).toMatchObject({ preferredDate: '2030-01-05', preferredSlot: 'morning' });
    expect(() => claimPayload({ description: 'Vòi nước lại rò rỉ sau ba ngày', preferredDate: '05/01/2030', preferredSlot: 'morning' }, [])).toThrow();
  });

  it('reads the chosen session back from the server', () => {
    const raw = { id: '11111111-1111-4111-8111-111111111111', serviceOrderId: '22222222-2222-4222-8222-222222222222', warrantyCoverageId: coverage, status: 'submitted', description: 'Vòi nước lại rò rỉ sau ba ngày', evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null, resolutionNotes: null, submittedAt: '2030-01-01T08:00:00.000Z', resolvedAt: null, technician: null, preferredDate: '2030-01-05', preferredSlot: 'evening' };
    expect(normalizeClaim(raw)).toMatchObject({ preferredDate: '2030-01-05', preferredSlot: 'evening' });
  });
});
