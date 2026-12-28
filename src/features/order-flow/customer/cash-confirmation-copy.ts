import { formatVnd } from '../../../utils/format';
import { validateDescriptionText } from '../../../utils/input-validation';

/** Same cap as the server for a discrepancy reason. */
export const CASH_DISPUTE_REASON_MAX = 2000;

/** Bug 418: a discrepancy reason needs words (not only emoji) and stays within the server's limit. */
export function cashDisputeReasonError(reason: string): string | null {
  const text = reason.trim();
  if (!text) return 'Hãy nhập lý do chênh lệch để kỹ thuật viên đối soát.';
  if ([...text].length > CASH_DISPUTE_REASON_MAX) return `Lý do chênh lệch tối đa ${CASH_DISPUTE_REASON_MAX} ký tự.`;
  const issue = validateDescriptionText(text);
  return issue ? 'Lý do chênh lệch cần có chữ hoặc số, không chỉ emoji hay ký hiệu.' : null;
}

/**
 * Bug 418: before "Đã trả đủ" is sent, warn when the typed amount is 0 or not what the technician declared,
 * because agreeing closes the cash step with that amount.
 */
export function cashAgreeWarning(declaredAmount: number | null | undefined, confirmedAmount: number | undefined): string | null {
  if (confirmedAmount === undefined) return null;
  if (confirmedAmount === 0) return `Bạn đang xác nhận đã trả ${formatVnd(0)}. Nếu bạn đã trả tiền cho kỹ thuật viên, hãy sửa lại số tiền.`;
  if (typeof declaredAmount === 'number' && Number.isFinite(declaredAmount) && confirmedAmount !== declaredAmount) {
    return `Số tiền bạn nhập khác số kỹ thuật viên khai báo (${formatVnd(declaredAmount)}). Nếu thực tế khác nhau, hãy chọn "Báo chênh lệch".`;
  }
  return null;
}
