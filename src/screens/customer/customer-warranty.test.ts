import type { WarrantyClaimView, WarrantyCoverageItem } from '../../api/orders.api';
import {
  claimNeedsCustomerAction,
  partWarrantyStanding,
  orderHasOpenWarrantyClaim,
  claimNeedsCustomerResponse,
  customerNextStep,
  formatWarrantyDate,
  isOpenWarrantyClaim,
  isWarrantyCoverageClaimable,
  sortWarrantyClaimsByPriority,
  validateWarrantyText,
  warrantyClaimDisplayMeta,
  warrantyCoverageLabel,
  warrantyCoverageTerm,
  warrantyCoverageUiStatus,
  warrantyCustomerPromptCopy,
} from './customer-warranty';

const coverage = (overrides: Partial<WarrantyCoverageItem> = {}): WarrantyCoverageItem => ({
  id: '11111111-1111-4111-8111-111111111111',
  warrantyDaysSnapshot: 30,
  note: 'Công sửa chữa',
  startsAt: '2026-09-01T00:00:00.000Z',
  expiresAt: '2026-10-30T00:00:00.000Z',
  status: 'ACTIVE',
  ...overrides,
});

const claim = (overrides: Partial<WarrantyClaimView> = {}): WarrantyClaimView => ({
  id: '22222222-2222-4222-8222-222222222222',
  serviceOrderId: '33333333-3333-4333-8333-333333333333',
  warrantyCoverageId: coverage().id,
  status: 'submitted',
  description: 'Thiết bị bị lỗi trở lại.',
  evidenceRefs: null,
  submittedAfterExpiry: false,
  customerResponse: null,
  awaitingPrompt: null,
  resolutionNotes: null,
  submittedAt: '2026-09-29T03:00:00.000Z',
  resolvedAt: null,
  technician: null,
  ...overrides,
});

describe('customer warranty helpers', () => {
  it.each(['submitted', 'accepted', 'inspected', 'in_progress', 'awaiting_customer', 'disputed'])(
    'treats %s as an open claim',
    (status) => expect(isOpenWarrantyClaim(status)).toBe(true),
  );

  it.each(['resolved', 'rejected'])(
    'treats %s as closed',
    (status) => expect(isOpenWarrantyClaim(status)).toBe(false),
  );

  it('allows one unresolved claim per order', () => {
    expect(orderHasOpenWarrantyClaim([claim(), claim({ id: 'c2', status: 'resolved' })])).toBe(true);
    expect(orderHasOpenWarrantyClaim([claim({ status: 'resolved' })])).toBe(false);
    expect(isWarrantyCoverageClaimable(coverage(), [claim()])).toBe(false);
    expect(isWarrantyCoverageClaimable(coverage({ expiresAt: '2999-01-01T00:00:00.000Z' }), [claim({ status: 'resolved' })])).toBe(true);
  });

  it('blocks a claim once the term is over, and for voided/unknown coverage', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
    try {
      expect(warrantyCoverageUiStatus(coverage())).toBe('EXPIRED');
      expect(isWarrantyCoverageClaimable(coverage({ status: 'EXPIRED' }), [])).toBe(false);
      expect(isWarrantyCoverageClaimable(coverage(), [])).toBe(false);
      expect(isWarrantyCoverageClaimable(coverage({ status: 'VOIDED' }), [])).toBe(false);
      expect(isWarrantyCoverageClaimable(coverage({ status: 'SOMETHING' }), [])).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('expires only ACTIVE coverage by date and keeps unknown status unclaimable', () => {
    jest.useFakeTimers().setSystemTime(new Date('2026-11-01T00:00:00.000Z'));
    try {
      const pastExpiry = '2026-10-30T00:00:00.000Z';
      const unknown = coverage({ status: 'SOMETHING', expiresAt: pastExpiry });
      const active = coverage({ status: 'ACTIVE', expiresAt: pastExpiry });

      expect(warrantyCoverageUiStatus(unknown)).toBe('UNKNOWN');
      expect(isWarrantyCoverageClaimable(unknown, [])).toBe(false);
      expect(warrantyCoverageUiStatus(active)).toBe('EXPIRED');
      expect(isWarrantyCoverageClaimable(active, [])).toBe(false);
    } finally {
      jest.useRealTimers();
    }
  });

  it('treats a pending session choice as something the customer has to do', () => {
    const waiting = claim({ status: 'submitted', customerSlotRequired: true });
    expect(claimNeedsCustomerAction(waiting)).toBe(true);
    expect(claimNeedsCustomerAction(claim({ status: 'resolved', customerSlotRequired: true }))).toBe(false);
    expect(warrantyClaimDisplayMeta(waiting).label).toBe('Cần bạn chọn buổi hẹn mới');
    expect(sortWarrantyClaimsByPriority([claim({ id: 'a' }), claim({ id: 'b', customerSlotRequired: true })])[0].id).toBe('b');
  });

  it('never exposes a raw inspection result in the customer status label', () => {
    expect(warrantyClaimDisplayMeta(claim({ status: 'inspected' })).label).toBe('Chờ quản lý dịch vụ duyệt');
  });

  it('uses completion-specific customer response copy', () => {
    expect(warrantyCustomerPromptCopy(claim({ status: 'awaiting_customer', awaitingPrompt: 'completion' }))).toMatchObject({
      agree: 'Đã khắc phục',
      dispute: 'Vẫn còn lỗi',
    });
  });

  it('requires 10..2000 chars for claim/dispute text', () => {
    expect(validateWarrantyText('short')).toMatch(/ít nhất 10/);
    expect(validateWarrantyText('0123456789')).toBeNull();
    expect(validateWarrantyText('a'.repeat(2001))).toMatch(/2000/);
  });

  it('formats dates in Vietnam timezone', () => {
    expect(formatWarrantyDate('2026-09-29T18:00:00.000Z')).toBe('30/09/2026');
  });

  it('names what a coverage covers, falling back to the note', () => {
    expect(warrantyCoverageLabel(coverage({ itemType: 'labor', itemDescription: 'Thay tụ' }))).toBe('Công sửa · Thay tụ');
    expect(warrantyCoverageLabel(coverage({ itemType: 'parts_equipment', itemDescription: 'Block' }))).toBe('Linh kiện · Block');
    expect(warrantyCoverageLabel(coverage({ itemType: null, itemDescription: null }))).toBe('Công sửa chữa');
  });

  it('shows days left while active and the end date once over', () => {
    const now = Date.parse('2026-10-01T00:00:00.000Z');
    expect(warrantyCoverageTerm(coverage(), now)).toBe('Bảo hành 30 ngày · đến 30/10/2026 · còn 29 ngày');
    expect(warrantyCoverageTerm(coverage({ status: 'EXPIRED' }), now)).toBe('Hết hạn 30/10/2026');
  });

  it('prioritizes claims awaiting customer response over open and closed claims', () => {
    const closed = claim({ id: 'closed', status: 'resolved', submittedAt: '2026-11-28T00:00:00.000Z' });
    const open = claim({ id: 'open', status: 'in_progress', submittedAt: '2026-11-27T00:00:00.000Z' });
    const waiting = claim({ id: 'waiting', status: 'awaiting_customer', customerResponse: null, submittedAt: '2026-11-26T00:00:00.000Z' });
    expect(claimNeedsCustomerResponse(waiting)).toBe(true);
    expect(claimNeedsCustomerResponse(claim({ status: 'awaiting_customer', customerResponse: 'agreed' }))).toBe(false);
    expect(sortWarrantyClaimsByPriority([closed, open, waiting]).map((c) => c.id)).toEqual(['waiting', 'open', 'closed']);
  });

  it('produces Web-aligned next-step guidance for customer claims', () => {
    expect(customerNextStep(claim({ status: 'awaiting_customer', awaitingPrompt: 'completion' }))).toMatchObject({
      urgent: true,
      tone: 'warning',
    });
    expect(customerNextStep({ ...claim({ status: 'submitted' }), customerSlotRequired: true })).toMatchObject({ title: 'Hãy chọn buổi hẹn mới', urgent: true });
    expect(customerNextStep({ ...claim({ status: 'in_progress' }), unfixableReview: true }).title).toBe('Đang tìm kỹ thuật viên khác cho bạn');
    expect(customerNextStep({ ...claim({ status: 'awaiting_customer' }), customerResponseDeadline: '2026-12-30T03:00:00Z' }).text).toContain('Hạn phản hồi');
    expect(customerNextStep({ ...claim({ status: 'accepted' }), unavailableReview: true })).toMatchObject({ title: 'Đang xem xét lịch của kỹ thuật viên' });
    expect(customerNextStep({ ...claim({ status: 'rejected' }), resolutionNotes: 'Khách hàng đã hủy yêu cầu.' })).toMatchObject({ title: 'Bạn đã hủy yêu cầu', done: true });
    expect(customerNextStep({ ...claim({ status: 'rejected' }), resolutionNotes: 'Lỗi do va đập' }).title).toBe('Không thuộc phạm vi bảo hành');
    expect(customerNextStep(claim({ status: 'resolved' }))).toMatchObject({
      done: true,
      tone: 'success',
    });
  });
});

describe('partWarrantyStanding', () => {
  const now = Date.parse('2026-12-23T00:00:00Z');
  const part = (warrantyDays: number | null, installedAt: string | null = '2026-12-20T00:00:00Z') => ({ source: 'technician_bought', warrantyDays, installedAt });
  it('tracks the technician warranty from the install day', () => {
    expect(partWarrantyStanding(part(30), now).active).toBe(true);
    expect(partWarrantyStanding(part(30), now).label).toContain('còn 27 ngày');
    expect(partWarrantyStanding(part(2), now)).toMatchObject({ active: false });
    expect(partWarrantyStanding(part(2), now).label).toContain('hết hạn');
  });
  it('says plainly when there is nothing to track', () => {
    expect(partWarrantyStanding(part(0), now).label).toBe('Thợ không bảo hành linh kiện này');
    expect(partWarrantyStanding(part(null), now).label).toBe('Thợ chưa ghi thời hạn bảo hành');
    expect(partWarrantyStanding(part(30, null), now).label).toBe('Thợ bảo hành 30 ngày');
  });
});

it('night 27/12: a claim the customer cancelled reads "Bạn đã hủy yêu cầu", not "Không được bảo hành"', () => {
  const view = (resolutionNotes: string | null) => ({ status: 'rejected', resolutionNotes, customerResponse: null } as unknown as Parameters<typeof warrantyClaimDisplayMeta>[0]);
  expect(warrantyClaimDisplayMeta(view('Khách hàng đã hủy yêu cầu.')).label).toBe('Bạn đã hủy yêu cầu');
  expect(warrantyClaimDisplayMeta(view('Lỗi do người dùng.')).label).toBe('Không được bảo hành');
});
