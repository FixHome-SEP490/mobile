import { supportPayload, reviewPayload, claimPayload, responsePayload, warrantyCommandPayload, allowedSupportTypes, normalizeClaim, normalizeReview } from './aftercare-contracts';
const order = '11111111-1111-4111-8111-111111111111', coverage = '22222222-2222-4222-8222-222222222222';
it('support sends exact DTO with reason1 and rejects authority/context injection', () => {
  expect(supportPayload({ caseType: 'other', reason: ' a ', description: ' ', serviceOrderId: order }, [])).toEqual({ caseType: 'other', reason: 'a', serviceOrderId: order });
  expect(() => supportPayload({ caseType: 'other', reason: 'a', serviceOrderId: order, holdCompletion: true } as never, [])).toThrow();
});
it('P6 permits only actual existing authorized refs, never arbitrary URL/local capture', () => {
  expect(claimPayload({ description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: ['existing-ref'] }, ['existing-ref']).evidenceRefs).toEqual(['existing-ref']);
  expect(() => claimPayload({ description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: ['file://photo'] }, ['file://photo'])).toThrow();
  expect(() => supportPayload({ caseType: 'other', reason: 'a', serviceOrderId: order, evidenceRefs: ['https://invented.test/a'] }, [])).toThrow();
});
it('role/phase support table is explicit and system-only warranty dispute is excluded', () => {
  expect(allowedSupportTypes('customer', 'no_order')).toEqual(['matching_exhausted', 'other']);
  expect(allowedSupportTypes('technician', 'no_order')).toEqual([]);
  expect(allowedSupportTypes('technician', 'UNDER_REPAIR')).toContain('technician_replacement');
  expect(allowedSupportTypes('customer', 'UNDER_REPAIR')).not.toContain('technician_replacement');
  expect(allowedSupportTypes('customer', 'COMPLETED')).not.toContain('warranty_dispute');
});
it('review is optional nested rating/comment only; invalid bounds and redundant ID are rejected', () => {
  expect(reviewPayload({ rating: 1, comment: 'Ổn' })).toEqual({ rating: 1, comment: 'Ổn' });
  for (const rating of [0, 6, 1.5]) expect(() => reviewPayload({ rating })).toThrow();
  expect(() => reviewPayload({ rating: 5, serviceOrderId: order } as never)).toThrow();
});
it('warranty respond requires real dispute text and agree does not express closure', () => {
  expect(responsePayload({ decision: 'agree' })).toEqual({ decision: 'agree' });
  expect(() => responsePayload({ decision: 'dispute', note: 'ngắn' })).toThrow();
  expect(() => responsePayload({ decision: 'agree', note: 'ngắn' })).toThrow();
});
it('technician commands match actual phases DTO; check-in requires neither GPS nor face', () => {
  expect(warrantyCommandPayload('check-in', {}, [])).toEqual({});
  expect(() => warrantyCommandPayload('check-in', { accuracyMeters: 2 }, [])).toThrow();
  expect(() => warrantyCommandPayload('propose', { result: 'not_covered', findings: 'Kiểm tra lỗi thực tế', notCoveredReasonCode: 'other', evidenceRefs: [] }, [])).toThrow();
  expect(warrantyCommandPayload('propose', { result: 'not_covered', findings: 'Kiểm tra lỗi thực tế', notCoveredReasonCode: 'expired', evidenceRefs: ['existing-ref'] }, ['existing-ref'])).toMatchObject({ result: 'not_covered', evidenceRefs: ['existing-ref'] });
  expect(() => warrantyCommandPayload('propose', { result: 'covered_part', findings: 'Linh kiện hỏng do lỗi', evidenceRefs: [], faultyInvoiceItemIds: ['11111111-1111-4111-8111-111111111111'] }, [])).toThrow();
  expect(warrantyCommandPayload('propose', { result: 'covered_part', findings: 'Linh kiện hỏng do lỗi', evidenceRefs: ['existing-ref'], faultyInvoiceItemIds: ['11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-111111111111'] }, ['existing-ref'])).toMatchObject({ result: 'covered_part', evidenceRefs: ['existing-ref'], faultyInvoiceItemIds: ['11111111-1111-4111-8111-111111111111'] });
  // A part fault must name the faulty lines.
  for (const bad of [undefined, [], ['not-a-uuid']]) {
    expect(() => warrantyCommandPayload('propose', { result: 'covered_part', findings: 'Linh kiện hỏng do lỗi', evidenceRefs: ['existing-ref'], faultyInvoiceItemIds: bad }, ['existing-ref'])).toThrow('Chọn ít nhất một linh kiện bị hỏng.');
  }
  expect(warrantyCommandPayload('propose', { result: 'covered_workmanship', findings: 'Mối nối bị lỏng do lắp' }, [])).not.toHaveProperty('faultyInvoiceItemIds');
  const L = '11111111-1111-4111-8111-111111111111', counted = (n: unknown) => ({ result: 'covered_part', findings: 'Linh kiện hỏng do lỗi', evidenceRefs: ['existing-ref'], faultyInvoiceItemIds: [L], faultyQuantities: { [L]: n } });
  expect(warrantyCommandPayload('propose', counted(1), ['existing-ref'])).toMatchObject({ faultyQuantities: { [L]: 1 } });
  for (const bad of [0, 1.5, 'x']) expect(() => warrantyCommandPayload('propose', counted(bad), ['existing-ref'])).toThrow();
  expect(warrantyCommandPayload('propose', { result: 'not_covered', findings: 'Kiểm tra lỗi thực tế', notCoveredReasonCode: 'force_majeure', evidenceRefs: ['existing-ref'] }, ['existing-ref'])).toMatchObject({ notCoveredReasonCode: 'force_majeure' });
  expect(() => warrantyCommandPayload('decline', { reasonCode: 'other' }, [])).toThrow();
});
it('review and claim readmodels reject foreign IDs and drop private backend/staff fields', () => {
  expect(() => normalizeReview({ id: 'review', serviceOrderId: 'foreign', rating: 5 }, order, 'customer')).toThrow();
  const row = { id: order, serviceOrderId: order, warrantyCoverageId: coverage, status: 'awaiting_customer', description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: null, submittedAfterExpiry: true, customerResponse: 'agreed', awaitingPrompt: 'completion', resolutionNotes: null, submittedAt: '2026-10-14T00:00:00Z', resolvedAt: null, technician: null, privateStaffField: 'PRIVATE' };
  expect(JSON.stringify(normalizeClaim(row, order))).not.toContain('PRIVATE');
  expect(normalizeClaim(row, order).status).toBe('awaiting_customer');
});
it('unknown warranty operation cannot fall through into proposal DTO validation', () => {
  expect(() => warrantyCommandPayload('staff-approve' as never, { result: 'covered_workmanship', findings: 'Kiểm tra lỗi thực tế' }, [])).toThrow();
});
it('keeps the approved inspection result and outcome a customer may read, and ignores odd shapes', () => {
  const row = { id: order, serviceOrderId: order, warrantyCoverageId: coverage, status: 'resolved', description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: null, submittedAfterExpiry: false, customerResponse: null, awaitingPrompt: null, resolutionNotes: null, submittedAt: '2026-11-22T00:07:00.000Z', resolvedAt: '2026-11-22T03:00:00.000Z', technician: null };
  const withResult = normalizeClaim({ ...row, outcomeCode: 'fixed', refundAmount: 0, inspection: { result: 'covered_part', reasonCode: null, findings: 'Van xả hỏng', evidenceRefs: ['https://cdn.test/a.jpg', 'javascript:1'], reServiceNotes: 'Đã thay van', reServiceEvidenceRefs: ['https://cdn.test/b.jpg'], completedAt: '2026-11-22T02:00:00.000Z', proposedResult: 'PRIVATE' } }, order);
  expect(withResult.inspection).toMatchObject({ result: 'covered_part', findings: 'Van xả hỏng', evidenceRefs: null, reServiceNotes: 'Đã thay van', reServiceEvidenceRefs: ['https://cdn.test/b.jpg'] });
  expect(withResult.outcomeCode).toBe('fixed');
  expect(JSON.stringify(withResult)).not.toContain('PRIVATE');
  expect(normalizeClaim(row, order)).not.toHaveProperty('inspection');
  expect(normalizeClaim({ ...row, inspection: 'oops', outcomeCode: 'x' }, order).inspection).toBeNull();
});
it('reads a claim assigned to a seeded technician whose id is not a v4 UUID (customer warranty screen stayed in error)', () => {
  const row = { id: order, serviceOrderId: order, warrantyCoverageId: coverage, status: 'awaiting_customer', description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: null, submittedAfterExpiry: false, customerResponse: 'agreed', awaitingPrompt: 'completion', resolutionNotes: null, submittedAt: '2026-10-14T00:00:00Z', resolvedAt: null, technician: { id: 'c0000000-0000-0000-0000-000000000012', fullName: 'Tho Dien Lanh 12' } };
  expect(normalizeClaim(row, order).technician).toEqual({ id: 'c0000000-0000-0000-0000-000000000012', fullName: 'Tho Dien Lanh 12' });
  expect(() => normalizeClaim({ ...row, technician: { id: 'not-a-uuid', fullName: 'x' } }, order)).toThrow();
});
it('handles proofRequired DTO options and customer proof normalization without leaking unknown fields', () => {
  expect(() => warrantyCommandPayload('check-in', {}, [], { proofRequired: true })).toThrow();
  expect(warrantyCommandPayload('check-in', { lat: 10.77, lng: 106.7, accuracyMeters: 12 }, [], { proofRequired: true })).toEqual({ lat: 10.77, lng: 106.7, accuracyMeters: 12 });
  expect(warrantyCommandPayload('propose', { result: 'not_covered', findings: 'Kiểm tra lỗi thực tế', notCoveredReasonCode: 'expired' }, [], { proofRequired: true })).toMatchObject({ result: 'not_covered', notCoveredReasonCode: 'expired' });
  expect(warrantyCommandPayload('complete', { notes: 'Đã khắc phục xong toàn bộ', lat: 10.77, lng: 106.7, accuracyMeters: 15 }, [], { proofRequired: true })).toEqual({ notes: 'Đã khắc phục xong toàn bộ', lat: 10.77, lng: 106.7, accuracyMeters: 15 });

  const row = {
    id: order, serviceOrderId: order, warrantyCoverageId: coverage, status: 'in_progress',
    description: 'Lỗi vẫn còn xuất hiện', evidenceRefs: null, submittedAfterExpiry: false,
    customerResponse: null, awaitingPrompt: null, resolutionNotes: null,
    submittedAt: '2026-11-28T08:00:00.000Z', resolvedAt: null, technician: null,
    proof: {
      enRouteAt: '2026-11-28T08:10:00.000Z', arrivedAt: '2026-11-28T08:30:00.000Z',
      distanceMeters: 25, faceVerified: true,
      beforePhotos: ['https://cdn.test/b1.jpg'], afterPhotos: ['https://cdn.test/a1.jpg'],
    },
  };
  expect(normalizeClaim(row, order).proof).toEqual(row.proof);
});

it('propose carries the warranty lines the technician ticked, for a covered result only, and refuses a malformed id', () => {
  const part = '11111111-1111-4111-8111-111111111111', line = '22222222-2222-4222-8222-222222222222';
  expect(warrantyCommandPayload('propose', { result: 'covered_workmanship', findings: 'Mối nối bị lỏng do lắp chưa chặt', coveredCoverageIds: [line, line] }, [], { proofRequired: true })).toMatchObject({ coveredCoverageIds: [line] });
  expect(warrantyCommandPayload('propose', { result: 'covered_part', findings: 'Linh kiện hỏng do lỗi', coveredCoverageIds: [line], faultyInvoiceItemIds: [part] }, [], { proofRequired: true })).toMatchObject({ coveredCoverageIds: [line], faultyInvoiceItemIds: [part] });
  expect(warrantyCommandPayload('propose', { result: 'not_covered', findings: 'Khách tự tháo lắp van', notCoveredReasonCode: 'customer_misuse', coveredCoverageIds: [line] }, [], { proofRequired: true })).not.toHaveProperty('coveredCoverageIds');
  expect(() => warrantyCommandPayload('propose', { result: 'covered_workmanship', findings: 'Mối nối bị lỏng do lắp chưa chặt', coveredCoverageIds: ['not-a-uuid'] }, [], { proofRequired: true })).toThrow('Hạng mục bảo hành chưa hợp lệ');
});
