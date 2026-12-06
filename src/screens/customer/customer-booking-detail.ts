import type { BookingItem } from '../../api/bookings.api';
import { orderDetailTarget } from './customer-order-detail';

interface BookingDetailSession {
  getUserId: () => string | null;
  subscribe: (listener: () => void) => () => void;
}

export interface BookingDetailState {
  booking: BookingItem | null;
  loading: boolean;
  refreshing: boolean;
  error: string | null;
}

export const initialBookingDetailState: BookingDetailState = {
  booking: null,
  loading: true,
  refreshing: false,
  error: null,
};

const BOOKING_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const deniedMessage = 'Bạn không có quyền xem yêu cầu đặt lịch này.';
const notFoundMessage = 'Không tìm thấy yêu cầu đặt lịch hoặc bạn không có quyền xem.';
const invalidIdMessage = 'Mã yêu cầu đặt lịch không hợp lệ.';

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export function bookingDetailTarget(bookingId: unknown): string | null {
  return typeof bookingId === 'string' && BOOKING_UUID.test(bookingId) ? bookingId : null;
}

export function urgencyLabel(urgency: string): string {
  switch (String(urgency).toUpperCase()) {
    case 'LOW':
      return 'Không gấp';
    case 'HIGH':
      return 'Ưu tiên cao';
    case 'EMERGENCY':
      return 'Khẩn cấp';
    default:
      return 'Bình thường';
  }
}

export function bookingStatusLabel(status: unknown): string {
  switch (String(status).toUpperCase()) {
    case 'SUBMITTED':
      return 'Đã gửi yêu cầu';
    case 'MATCHING':
      return 'Đang tìm kỹ thuật viên';
    case 'MATCHED':
      return 'Đã ghép kỹ thuật viên';
    case 'CONFIRMED':
      return 'Đã xác nhận';
    case 'CLOSED':
      return 'Chưa có thợ nhận';
    case 'CANCELLED':
      return 'Đã hủy';
    default:
      return 'Đang xử lý';
  }
}

/**
 * The customer may give the technicians more time while the booking is still
 * matching, has at least one pending invitation, has no order yet and its
 * appointment window has not ended. Same rule as the web booking page.
 */
export function canExtendMatching(booking: BookingItem | null | undefined, now: number = Date.now()): boolean {
  if (!booking || String(booking.status).toUpperCase() !== 'MATCHING' || booking.serviceOrderId) return false;
  const end = Date.parse(String(booking.preferredEndAt ?? ''));
  if (!Number.isFinite(end) || end <= now) return false;
  return (booking.invitations ?? []).some((invitation) => String(invitation.status).toUpperCase() === 'PENDING');
}

export type BookingNextActionKind = 'choose_technician' | 'open_order' | 'wait' | 'none';

export interface BookingNextAction {
  kind: BookingNextActionKind;
  title: string;
  detail: string;
  primaryLabel: string | null;
  serviceOrderId: string | null;
}

export function bookingNextAction(booking: BookingItem): BookingNextAction {
  const status = String(booking.status).toUpperCase();
  const serviceOrderId = orderDetailTarget(booking.serviceOrderId);

  const end = Date.parse(String(booking.preferredEndAt ?? ''));
  if (status === 'CLOSED' && !serviceOrderId && !(end > Date.now())) {
    return {
      kind: 'none',
      title: 'Lịch hẹn đã quá hạn',
      detail: 'Khung giờ hẹn đã kết thúc nên không thể chọn lại kỹ thuật viên cho yêu cầu này. Hãy đặt lịch mới.',
      primaryLabel: null,
      serviceOrderId: null,
    };
  }

  if (status === 'CLOSED') {
    return {
      kind: 'choose_technician',
      title: 'Chọn lại kỹ thuật viên',
      detail: 'Vòng mời trước đã kết thúc. Bạn có thể chọn lại kỹ thuật viên; hệ thống sẽ kiểm tra điều kiện mới nhất trước khi gửi lời mời.',
      primaryLabel: 'Chọn lại kỹ thuật viên',
      serviceOrderId,
    };
  }

  if (serviceOrderId) {
    return {
      kind: 'open_order',
      title: 'Đơn sửa chữa đã được tạo',
      detail: 'Yêu cầu đặt lịch đã chuyển sang đơn sửa chữa. Mở đơn để xem kỹ thuật viên, tiến độ và việc bạn cần làm tiếp theo.',
      primaryLabel: 'Xem đơn sửa chữa',
      serviceOrderId,
    };
  }

  if (status === 'SUBMITTED') {
    return {
      kind: 'choose_technician',
      title: 'Chọn kỹ thuật viên',
      detail: 'Yêu cầu đã được ghi nhận. Hãy chọn 1 hoặc 2 kỹ thuật viên theo thứ tự ưu tiên để tiếp tục.',
      primaryLabel: 'Chọn kỹ thuật viên',
      serviceOrderId: null,
    };
  }

  if (status === 'MATCHING') {
    return {
      kind: 'wait',
      title: 'Đang chờ kỹ thuật viên phản hồi',
      detail: 'Lời mời đang được xử lý theo thứ tự ưu tiên. Bạn không cần gửi lại yêu cầu.',
      primaryLabel: null,
      serviceOrderId: null,
    };
  }

  if (status === 'MATCHED' || status === 'CONFIRMED') {
    return {
      kind: 'wait',
      title: 'Đang hoàn tất ghép kỹ thuật viên',
      detail: 'Hệ thống đang hoàn tất liên kết đơn sửa chữa.',
      primaryLabel: null,
      serviceOrderId: null,
    };
  }

  if (status === 'CANCELLED') {
    return {
      kind: 'none',
      title: 'Yêu cầu đã hủy',
      detail: 'Yêu cầu đặt lịch này đã kết thúc. Bạn có thể tạo yêu cầu mới khi cần.',
      primaryLabel: null,
      serviceOrderId: null,
    };
  }

  return {
    kind: 'wait',
    title: 'Đang xử lý yêu cầu',
    detail: 'Trạng thái sẽ tự cập nhật.',
    primaryLabel: null,
    serviceOrderId: null,
  };
}

export function createBookingDetailLoader(
  getBooking: (id: string) => Promise<BookingItem>,
  write: (state: BookingDetailState) => void,
  session: BookingDetailSession,
) {
  let state = initialBookingDetailState;
  let active = false;
  let ownerId: string | null = null;
  let bookingId: string | null = null;
  let requestGeneration = 0;
  let loaded = false;
  let inFlight: Promise<void> | null = null;
  let unsubscribe: (() => void) | undefined;

  const authorized = () => ownerId !== null && session.getUserId() === ownerId;
  const publish = (patch: Partial<BookingDetailState>) => {
    state = { ...state, ...patch };
    if (active) write(state);
  };
  const invalidate = () => {
    ++requestGeneration;
    inFlight = null;
  };
  const clearWith = (message: string) => {
    invalidate();
    loaded = false;
    publish({ ...initialBookingDetailState, loading: false, error: message });
  };
  const denyAccess = () => clearWith(deniedMessage);

  /** `quiet`: background poll — no spinner, and a failed read keeps the last good booking. */
  function refresh(force = false, quiet = false): Promise<void> {
    if (!active || !authorized() || !bookingId) return Promise.resolve();
    const target = bookingDetailTarget(bookingId);
    if (!target) {
      clearWith(invalidIdMessage);
      return Promise.resolve();
    }
    if (inFlight && !force) return inFlight;

    const generation = ++requestGeneration;
    const valid = () => active && authorized() && generation === requestGeneration;
    if (!quiet || !loaded) publish({ loading: !loaded, refreshing: loaded, error: null });

    const request = (async () => {
      try {
        const fetched = await getBooking(target);
        if (!valid()) return;
        if (!fetched || fetched.id !== target || fetched.customerId !== ownerId) {
          clearWith(notFoundMessage);
          return;
        }
        loaded = true;
        publish({ booking: fetched, error: null });
      } catch (error) {
        if (!valid()) return;
        const status = statusOf(error);
        if (status === 401 || status === 403) {
          denyAccess();
          return;
        }
        if (status === 400) {
          clearWith(invalidIdMessage);
          return;
        }
        if (status === 404) {
          clearWith(notFoundMessage);
          return;
        }
        if (!quiet) publish({ error: 'Không thể tải chi tiết yêu cầu đặt lịch. Vui lòng thử lại.' });
      } finally {
        if (valid() && !(quiet && loaded)) publish({ loading: false, refreshing: false });
      }
    })();

    inFlight = request;
    void request.then(() => {
      if (valid()) inFlight = null;
    });
    return request;
  }

  function blur() {
    active = false;
    invalidate();
    unsubscribe?.();
    unsubscribe = undefined;
  }

  return {
    refresh,
    blur,
    focus(id: string) {
      blur();
      const nextOwner = session.getUserId();
      if (nextOwner !== ownerId || id !== bookingId) {
        state = initialBookingDetailState;
        loaded = false;
      }
      ownerId = nextOwner;
      bookingId = id;
      active = true;
      unsubscribe = session.subscribe(() => {
        if (session.getUserId() === ownerId) return;
        ownerId = null;
        denyAccess();
      });
      if (!authorized()) {
        denyAccess();
        return Promise.resolve();
      }
      return refresh();
    },
  };
}
