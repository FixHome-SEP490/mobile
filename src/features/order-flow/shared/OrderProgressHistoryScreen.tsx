import React from 'react';
import { NOT_OPENABLE } from './notice-copy';
import { serviceOrderStatusView } from '../../../screens/technician/technician-status';
import { useNavigation } from '@react-navigation/native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';
import { vnDateTimeString } from '../../../utils/vn-time';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { backFromFlow } from '../navigation/resume-order';
import { looksUntranslated } from '../../../utils/api-error-messages';
import type { OrderHistoryEntry } from '../domain/order-session.types';

/** Vietnamese step names when the server sends no title (older servers); never the raw English reason (bug 378). */
const STEP_LABELS: Record<string, string> = {
  ACCEPTED: 'Kỹ thuật viên đã nhận đơn',
  EN_ROUTE: 'Kỹ thuật viên đang đến',
  UNDER_REPAIR: 'Đang sửa chữa',
  COMPLETED: 'Đã hoàn thành',
  CANCELLED: 'Đơn đã hủy',
};

export function historyEntryTitle(entry: Pick<OrderHistoryEntry, 'title' | 'toStatus'>): string {
  if (entry.title && !looksUntranslated(entry.title)) return entry.title;
  return STEP_LABELS[entry.toStatus] ?? serviceOrderStatusView(entry.toStatus).label;
}

/** A note is shown only when it is Vietnamese text and adds something to the title. */
export function historyEntryNote(entry: Pick<OrderHistoryEntry, 'title' | 'toStatus' | 'reason'>): string | null {
  const reason = entry.reason?.trim();
  if (!reason || looksUntranslated(reason) || reason === historyEntryTitle(entry)) return null;
  return reason;
}

const ACTOR_LABELS: Record<string, string> = {
  customer: 'Khách hàng',
  technician: 'Kỹ thuật viên',
  admin: 'Quản trị viên',
  service_manager: 'Quản lý dịch vụ',
  system: 'Hệ thống',
};

export default function OrderProgressHistoryScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const canRefresh = snapshot?.access === 'current' && !!key;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.history.status === 'loading';
  const current = snapshot?.access === 'current' && snapshot.order.status === 'ready';
  const historicalTech = snapshot?.access === 'historical' && key?.role === 'technician';
  useLoadUnloadedResources(snapshot, ['history'], loadResource);
  const resource = snapshot?.resources.history;
  return <TaskScreenShell title="Lịch sử tiến độ" onBack={() => backFromFlow(navigation)}
    secondary={{ label: 'Làm mới dữ liệu', testID: 'readonly-detail-refresh', disabled: !canRefresh || refreshing,
      onPress: () => { if (canRefresh && !refreshing) void refresh('manual'); } }}>
    {historicalTech && <ReadOnlyNotice>Đơn lịch sử chỉ có bản tóm tắt bảy trường do máy chủ cấp. Không tải lịch sử, hồ sơ đặt chỗ hoặc tài nguyên chi tiết.</ReadOnlyNotice>}
    {!current && !historicalTech && <ReadOnlyNotice>{snapshot?.access === 'revoked' ? NOT_OPENABLE : 'Lịch sử chỉ tải sau khi xác minh quyền xem đơn hiện tại.'}</ReadOnlyNotice>}
    {current && resource?.status === 'loading' && <ReadOnlyNotice>Đang tải lịch sử từ máy chủ…</ReadOnlyNotice>}
    {current && resource?.status === 'error' && <ReadOnlyNotice>Chưa tải được lịch sử. Ứng dụng sẽ tự thử lại.</ReadOnlyNotice>}
    {current && resource?.status === 'ready' && resource.data.length === 0 && <ReadOnlyNotice>Máy chủ chưa có mục lịch sử tiến độ cho đơn này.</ReadOnlyNotice>}
    {current && resource?.status === 'ready' && resource.data.map(entry => <Section key={entry.id} title={historyEntryTitle(entry)}>
      <DetailRow label="Thời điểm" value={vnDateTimeString(entry.createdAt)} />
      {entry.fromStatus && <DetailRow label="Trạng thái trước" value={serviceOrderStatusView(entry.fromStatus).label} />}
      {entry.actorRole && <DetailRow label="Vai trò thực hiện" value={ACTOR_LABELS[String(entry.actorRole).toLowerCase()] ?? 'Hệ thống'} />}
      {historyEntryNote(entry) && <DetailRow label="Ghi chú" value={historyEntryNote(entry)} />}
    </Section>)}
  </TaskScreenShell>;
}
