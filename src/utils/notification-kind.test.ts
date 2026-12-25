import { notificationKind } from './notification-kind';

describe('notificationKind', () => {
  it('marks approvals green and rejections or cancellations red', () => {
    expect(notificationKind('QUOTATION_APPROVED')).toEqual({ tone: 'success', icon: 'check' });
    expect(notificationKind('ADDITIONAL_COST_REJECTED')).toEqual({ tone: 'danger', icon: 'close' });
    expect(notificationKind('ORDER_CANCELLED')).toEqual({ tone: 'danger', icon: 'close' });
    expect(notificationKind('BOOKING_CANCELLED_BY_CUSTOMER')?.tone).toBe('danger');
  });

  it('covers the order milestones web labels', () => {
    expect(notificationKind('TECHNICIAN_EN_ROUTE')?.icon).toBe('truck');
    expect(notificationKind('TECHNICIAN_ARRIVED')?.tone).toBe('success');
    expect(notificationKind('COMPLETION_REQUESTED')?.tone).toBe('warning');
    expect(notificationKind('ORDER_COMPLETED')?.tone).toBe('success');
    expect(notificationKind('QUOTATION_SENT')).toEqual({ tone: 'info', icon: 'cash' });
  });

  it('covers warranty notifications with shield and milestone icons', () => {
    expect(notificationKind('WARRANTY_CUSTOMER_RESPONSE_NEEDED')).toEqual({ tone: 'warning', icon: 'shield' });
    expect(notificationKind('WARRANTY_CLAIM_ACCEPTED')).toEqual({ tone: 'success', icon: 'shield' });
    expect(notificationKind('WARRANTY_TECHNICIAN_ARRIVED')).toEqual({ tone: 'success', icon: 'check' });
    expect(notificationKind('WARRANTY_TECHNICIAN_EN_ROUTE')).toEqual({ tone: 'info', icon: 'truck' });
  });

  it('covers the live-tracking pushes: technician nearby (customer) and check-in reminder (technician)', () => {
    expect(notificationKind('TECHNICIAN_NEARBY')).toEqual({ tone: 'info', icon: 'truck' });
    expect(notificationKind('CHECKIN_REMINDER')).toEqual({ tone: 'warning', icon: 'clipboard' });
  });

  it('covers the guarantee and the quote review', () => {
    expect(notificationKind('GUARANTEE_RELEASED')).toEqual({ tone: 'info', icon: 'shield' });
    expect(notificationKind('QUOTE_DISPUTE_OPENED')).toEqual({ tone: 'info', icon: 'clipboard' });
    expect(notificationKind('QUOTATION_REJECTED')?.tone).toBe('danger');
  });

  it('leaves unknown or empty types to the caller default', () => {
    expect(notificationKind('SOMETHING_NEW')).toBeNull();
    expect(notificationKind(undefined)).toBeNull();
  });
});
