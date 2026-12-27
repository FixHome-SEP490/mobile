import { customerWarrantyStepBar } from './warranty-timeline';

const claim = (status: string, extra: Record<string, unknown> = {}) => ({ status, proof: null, visitCheckedInAt: null, ...extra }) as never;

it('names the step the customer waits on and how many of the six steps are reached', () => {
  expect(customerWarrantyStepBar(claim('submitted'))).toEqual({ label: 'Chờ kỹ thuật viên nhận', total: 6, reached: 1 });
  expect(customerWarrantyStepBar(claim('disputed'))).toEqual({ label: 'Đang xem xét phản đối', total: 6, reached: 5 });
  expect(customerWarrantyStepBar(claim('accepted'))).toEqual({ label: 'Chờ đến lịch kiểm tra', total: 6, reached: 2 });
  expect(customerWarrantyStepBar(claim('accepted', { proof: { enRouteAt: '2026-12-16T01:00:00.000Z' } }))).toEqual({ label: 'Kỹ thuật viên kiểm tra', total: 6, reached: 3 });
  expect(customerWarrantyStepBar(claim('accepted', { visitCheckedInAt: '2026-12-16T01:00:00.000Z' })).reached).toBe(3);
  expect(customerWarrantyStepBar(claim('inspected'))).toMatchObject({ label: 'Chờ duyệt kết luận', reached: 4 });
  expect(customerWarrantyStepBar(claim('in_progress'))).toMatchObject({ label: 'Đang bảo hành', reached: 5 });
  expect(customerWarrantyStepBar(claim('awaiting_customer'))).toMatchObject({ label: 'Xác nhận kết quả', reached: 6 });
});

it('fills the bar once the claim is closed, and says how it ended', () => {
  expect(customerWarrantyStepBar(claim('resolved'))).toEqual({ label: 'Đã hoàn tất', total: 6, reached: 6 });
  expect(customerWarrantyStepBar(claim('rejected'))).toEqual({ label: 'Không thuộc bảo hành', total: 6, reached: 6 });
  expect(customerWarrantyStepBar(claim('rejected', { resolutionNotes: 'Khách hàng đã hủy yêu cầu.' }))).toEqual({ label: 'Bạn đã hủy yêu cầu', total: 6, reached: 6 });
});
