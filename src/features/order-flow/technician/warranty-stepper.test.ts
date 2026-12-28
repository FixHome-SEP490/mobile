import type { TechnicianWarrantyClaim } from '../../../api/technician-warranty.api';
import { warrantyStepperSteps } from './warranty-stepper';

const claim = (status: string, visit: object | null = { status: 'scheduled', proof: { proofRequired: true, enRouteAt: null, departAvailableAt: null } }) =>
  ({ status, visit } as unknown as TechnicianWarrantyClaim);
const current = (c: TechnicianWarrantyClaim, now?: number) => warrantyStepperSteps(c, now).find(s => s.state === 'current')?.n;

describe('warranty stepper (same chain as the technician web page)', () => {
  it('walks accepted → on the way → arrived → conclusion → manager approval → working → customer', () => {
    expect(current(claim('submitted'))).toBe(1);
    expect(current(claim('accepted'))).toBe(2);
    expect(current(claim('accepted', { status: 'scheduled', proof: { proofRequired: true, enRouteAt: 'x', departAvailableAt: null } }))).toBe(3);
    expect(current(claim('accepted', { status: 'checked_in', proof: { proofRequired: true, enRouteAt: 'x', departAvailableAt: null } }))).toBe(4);
    expect(current(claim('inspected'))).toBe(5);
    expect(current(claim('in_progress'))).toBe(6);
    expect(current(claim('awaiting_customer'))).toBe(7);
    expect(current(claim('resolved'))).toBeUndefined();
  });

  it('keeps step 1 current until set-out opens an hour before the appointment', () => {
    const early = claim('accepted', { status: 'scheduled', proof: { proofRequired: true, enRouteAt: null, departAvailableAt: '2030-01-05T10:00:00.000Z' } });
    expect(current(early, Date.parse('2030-01-05T09:00:00.000Z'))).toBe(1);
    expect(current(early, Date.parse('2030-01-05T10:00:00.000Z'))).toBe(2);
  });

  it('omits skipped repair and customer steps when a claim is rejected directly', () => {
    const rejectedSteps = warrantyStepperSteps(claim('rejected', null));
    expect(rejectedSteps.map(s => s.label)).toEqual(['Đã nhận yêu cầu', 'Quản lý dịch vụ kết luận', 'Không được bảo hành']);
    expect(rejectedSteps.every(s => s.state === 'done')).toBe(true);
  });
});

it('night 27/12: a claim the customer cancelled ends on "Khách đã hủy", with no manager conclusion step', () => {
  const cancelled = { status: 'rejected', visit: null, resolutionNotes: 'Khách hàng đã hủy yêu cầu.' } as unknown as TechnicianWarrantyClaim;
  expect(warrantyStepperSteps(cancelled).map(s => s.label)).toEqual(['Đã nhận yêu cầu', 'Khách đã hủy']);
  const concluded = { status: 'rejected', visit: null, resolutionNotes: 'Hư hỏng do va đập.' } as unknown as TechnicianWarrantyClaim;
  expect(warrantyStepperSteps(concluded).map(s => s.label)).toEqual(['Đã nhận yêu cầu', 'Quản lý dịch vụ kết luận', 'Không được bảo hành']);
});
