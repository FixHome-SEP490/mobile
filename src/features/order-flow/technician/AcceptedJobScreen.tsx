import React, { useEffect, useState } from 'react';
import { NOT_OPENABLE, UNKNOWN_RESULT } from '../shared/notice-copy';
import { View } from 'react-native';
import { useNavigation } from '@react-navigation/native';

import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { useTechnicianArrivalProof } from './useTechnicianArrivalProof';
import { DetailRow, ReadOnlyNotice, TaskScreenShell } from '../shared/TaskScreenShell';
import TechnicianOrderHub from '../shared/TechnicianOrderHub';
import { vnDateTimeString } from '../../../utils/vn-time';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';
import RoutePreviewCard from './RoutePreviewCard';
import { departGateWake } from './depart-gate-wake';

import { visitGroupsApi } from '../../../api/visit-groups.api';
import { useVisitDeviceNames, visitServiceTitle } from '../../../utils/visit-label';

const readVisitNames = async (groupId: string) =>
  [...(await visitGroupsApi.getCheckout(groupId)).devices].sort((a, b) => a.sequence - b.sequence).map((d) => d.serviceName || d.deviceLabel);

/** T02 — ACCEPTED. Explicit two-step departure through the frozen controller. No location tracking here. */
export default function AcceptedJobScreen() {
  const { key, snapshot, refresh } = useOrderSession();
  const { controller, state } = useTechnicianArrivalProof();
  const navigation = useNavigation<any>();
  // Local confirm draft is keyed by session/order owner: a revoked session,
  // reassignment, or order switch hides it without an effect-driven reset.
  const [draft, setDraft] = useState<{ owner: string | null; confirming: boolean }>({ owner: null, confirming: false });
  const owner = key ? `${key.userId}/${key.sessionGeneration}/${key.serviceOrderId}` : null;
  const confirming = draft.owner === owner && draft.confirming;

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const assignmentValid = !!order && !!key && order.technician?.id === key.userId && order.id === key.serviceOrderId;
  const revoked = !snapshot || snapshot.access !== 'current' || !key || !order || !assignmentValid;
  const refreshing = snapshot?.order.status === 'loading';
  const canRefresh = snapshot?.access === 'current' && !!key && !refreshing;
  const busy = state.phase === 'submitting' || state.phase === 'verifying';
  // #445(2): a visit of several devices names them all, not only the device this order belongs to.
  const visitNames = useVisitDeviceNames(order?.visitGroupId, readVisitNames);
  const serviceValue = order?.visitGroupId
    ? visitNames && visitNames.length > 1
      ? visitServiceTitle(visitNames, order.serviceName)

      : `${order.serviceName || 'Thiết bị'} (lượt sửa nhiều thiết bị)`
    : order?.serviceName;

  // Re-evaluated on a 30s tick so the depart button lights up on time.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const opensAt = order?.departAvailableAt ? Date.parse(order.departAvailableAt) : Number.NaN;
  // #391: also at the exact opening time and when the app comes back to the front (timers sleep in the background),
  // so "Chưa đến giờ" never outlives the opening time until a tap.
  useEffect(() => departGateWake(opensAt, () => setNowTick(Date.now())), [opensAt]);

  const timeGatePassed = !revoked && Number.isFinite(opensAt) && (opensAt as number) <= nowTick;
  const canDepart = !revoked && !busy && order?.status === 'ACCEPTED' && timeGatePassed;

  const primaryLabel = busy
    ? 'Đang xử lý…'
    : state.phase === 'unknown'
      ? 'Kiểm tra lại'
      : confirming
        ? 'Xác nhận xuất phát'
        : 'Bắt đầu di chuyển';

  const onPrimary = () => {
    if (revoked || busy) return;
    if (state.phase === 'unknown') {
      void controller.verify();
      return;
    }
    if (!confirming) {
      setDraft({ owner, confirming: true });
      return;
    }
    void controller.depart();
  };

  return (
    <TaskScreenShell
      title="Chuẩn bị di chuyển"
      stage={1}
      onBack={() => backFromFlow(navigation)}
      secondary={{
        label: confirming ? 'Hủy xác nhận' : 'Làm mới dữ liệu',
        testID: confirming ? 'depart-cancel' : 'task-refresh',
        disabled: busy || (!confirming && !canRefresh),
        onPress: () => {
          if (busy) return;
          if (confirming) setDraft({ owner, confirming: false });
          else if (canRefresh) void refresh('manual');
        },
      }}
      primary={{
        label: primaryLabel,
        testID: 'depart-confirm',
        disabled: revoked || busy || (!canDepart && state.phase !== 'unknown'),
        onPress: onPrimary,
      }}
    >
      <View style={{ backgroundColor: colors.surface, borderRadius: 14, paddingHorizontal: spacing.md }}>
        <DetailRow label="Mã đơn" value={order?.code} />
        <DetailRow label="Dịch vụ" value={serviceValue} />

        <DetailRow
          label="Lịch hẹn"
          value={order?.scheduledAt ? vnDateTimeString(order.scheduledAt) : 'Chưa có thông tin'}
        />
        <DetailRow label="Địa chỉ" value={order?.addressSummary} />
        <DetailRow
          label="Được phép xuất phát từ"
          value={
            order?.departAvailableAt && Number.isFinite(Date.parse(order.departAvailableAt))
              ? vnDateTimeString(order.departAvailableAt)
              : 'Chưa có thông tin'
          }
        />
      </View>
      {!revoked && order ? <RoutePreviewCard order={order} /> : null}
      {revoked ? (
        <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice>
      ) : !timeGatePassed ? (
        <ReadOnlyNotice>Chưa đến giờ được phép xuất phát theo máy chủ. Nút xuất phát sẽ mở khi đến thời điểm cho phép.</ReadOnlyNotice>
      ) : confirming && state.phase !== 'unknown' ? (
        <ReadOnlyNotice>Hãy xác nhận bạn đã sẵn sàng di chuyển tới điểm hẹn. Chỉ nhấn xác nhận khi bạn thực sự bắt đầu đi.</ReadOnlyNotice>
      ) : null}
      {state.phase === 'denied' && state.message ? (
        <ReadOnlyNotice>{state.message}</ReadOnlyNotice>
      ) : null}
      {state.phase === 'unknown' ? (
        <ReadOnlyNotice>{UNKNOWN_RESULT}</ReadOnlyNotice>
      ) : null}
      {state.phase === 'resolved' && order?.status === 'ACCEPTED' ? (
        <ReadOnlyNotice>Đã ghi nhận. Đang cập nhật trạng thái…</ReadOnlyNotice>
      ) : null}
      <TechnicianOrderHub />
    </TaskScreenShell>
  );
}
