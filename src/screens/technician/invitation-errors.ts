import { extractApiErrorMessage } from '../../utils/input-validation';
import { errorCodeOf } from '../../features/order-flow/technician/command-errors';

/**
 * T7: why the server refused to let this technician take (or answer) an invitation. The eligibility check returns its
 * reason as an English sentence in the error message; each one becomes something the technician can act on.
 */
const ELIGIBILITY_REASONS: Record<string, string> = {
  'technician account is not active': 'Tài khoản của bạn đang tạm ngưng nên chưa nhận việc được. Hãy liên hệ bộ phận hỗ trợ FixHome.',
  'technician is unavailable or suspended': 'Bạn đang bị tạm ngưng nhận việc mới. Xem chi tiết trong Hồ sơ hoặc liên hệ bộ phận hỗ trợ FixHome.',
  'technician is unavailable or paused': 'Bạn đang tắt nhận việc. Hãy bật lại trạng thái nhận việc rồi thử lại.',
  'technician is not verified': 'Hồ sơ của bạn chưa được duyệt nên chưa nhận việc được.',
  'service is not offered or not yet verified': 'Dịch vụ này chưa có trong kỹ năng đã được duyệt của bạn.',
  'active unpaid platformdue': 'Bạn còn khoản phí chưa thanh toán cho FixHome. Hãy thanh toán trong Ví rồi nhận việc.',
  'minimum wallet balance is required to accept new jobs': 'Số dư ví chưa đạt mức tối thiểu để nhận việc mới. Hãy nạp thêm vào Ví rồi thử lại.',
  'booking time window is missing': 'Khung giờ của yêu cầu này không còn hợp lệ.',
  'booking time window is invalid or expired': 'Khung giờ của yêu cầu này đã qua.',
  'technician has time off': 'Bạn đã đăng ký nghỉ trong khung giờ này.',
  'outside working schedule': 'Khung giờ này nằm ngoài lịch làm việc của bạn.',
  'technician is on another job': 'Bạn đang có đơn khác chưa xong trong thời gian này.',
  'scheduled job in this session is not done': 'Bạn còn đơn trong buổi này chưa xong.',
  'session already booked': 'Bạn đã có đơn khác trong buổi này.',
  'assignment schedule conflict': 'Khung giờ này trùng với đơn khác của bạn.',
  'booking location is missing': 'Yêu cầu này chưa có vị trí hợp lệ.',
  'technician location is missing': 'Chưa xác định được vị trí của bạn. Hãy bật định vị hoặc cập nhật địa chỉ.',
  'outside technician service areas': 'Địa chỉ khách nằm ngoài khu vực phục vụ của bạn.',
  'outside technician service radius': 'Địa chỉ khách nằm ngoài bán kính phục vụ của bạn.',
  'technician withdrew from this booking': 'Bạn đã rút khỏi yêu cầu này trước đó.',
  'technician declined this booking': 'Bạn đã từ chối yêu cầu này trước đó.',
  'previous technician is excluded from this interrupted booking': 'Bạn không thể nhận lại yêu cầu này.',
  'visit is no longer open': 'Lời mời này không còn hiệu lực.',
};

function rawMessage(error: unknown): string {
  const data = (error as { response?: { data?: { error?: { message?: unknown }; message?: unknown } } } | null | undefined)?.response?.data;
  const message = data?.error?.message ?? data?.message;
  return typeof message === 'string' ? message.trim().replace(/\.$/, '').toLowerCase() : '';
}

/** The Vietnamese reason for a refused invitation answer; never an HTTP status or an error code. */
export function invitationRefusalMessage(error: unknown, action: 'ACCEPT' | 'DECLINE'): string {
  const code = errorCodeOf(error);
  const reason = ELIGIBILITY_REASONS[rawMessage(error)];
  if (code === 'PHONE_NOT_VERIFIED') return 'Bạn cần xác thực số điện thoại trong Hồ sơ trước khi nhận việc.';
  if (code === 'WORK_SUSPENDED') return reason ?? 'Bạn đang bị tạm ngưng nhận việc mới. Xem chi tiết trong Hồ sơ hoặc liên hệ bộ phận hỗ trợ FixHome.';
  if (code === 'TECHNICIAN_NOT_ELIGIBLE') return reason ?? extractApiErrorMessage(error, 'Bạn chưa đủ điều kiện nhận việc này.');
  if (code === 'INVITATION_ALREADY_TAKEN' || code === 'INVITATION_EXPIRED') return 'Lời mời này không còn hiệu lực.';
  if (reason) return reason;
  return extractApiErrorMessage(error, action === 'ACCEPT'
    ? 'Hệ thống chưa cho nhận việc này. Hãy làm mới danh sách lời mời.'
    : 'Hệ thống chưa nhận lời từ chối. Hãy làm mới danh sách lời mời.');
}
