import { cancellationLines, readCancellation } from './order-cancellation';

const CASE = '33333333-3333-4333-8333-333333333333';
const unreasonable = { by: 'service_manager', reason: 'Quản lý dịch vụ kết luận báo giá không hợp lý', at: '2026-12-25T03:00:00.000Z',
  quoteDispute: { decision: 'UNREASONABLE', decidedAt: '2026-12-25T03:00:00.000Z', caseId: CASE } };

it('says who ended the order and the conclusion on the quote once', () => {
  expect(cancellationLines(readCancellation(unreasonable), 'technician')).toEqual([
    'Quản lý dịch vụ đã hủy đơn.', 'Quản lý dịch vụ kết luận báo giá không hợp lý.',
  ]);
});
it('names the reader correctly and keeps a different reason next to the conclusion', () => {
  const c = readCancellation({ by: 'customer', reason: 'Khách từ chối báo giá', at: null, quoteDispute: { decision: 'REVISION_REQUESTED', decidedAt: null, caseId: null } });
  expect(c?.quoteDispute?.decision).toBe('NEW_QUOTE_REQUIRED');
  expect(cancellationLines(c, 'customer')).toEqual(['Bạn đã hủy đơn.', 'Lý do: Khách từ chối báo giá.', 'Quản lý dịch vụ yêu cầu báo giá mới.']);
  expect(cancellationLines(c, 'technician')[0]).toBe('Khách hàng đã hủy đơn.');
});
it('tolerates an older server, unknown values and raw codes', () => {
  expect(readCancellation(undefined)).toBeNull();
  expect(readCancellation({})).toBeNull();
  expect(readCancellation({ by: 'robot', reason: 'SUPPORT_REBOOK_CONSENT', at: 'x', quoteDispute: { decision: 'WHAT' } })).toBeNull();
  expect(cancellationLines(null, 'customer')).toEqual([]);
});
