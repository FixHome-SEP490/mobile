import React from 'react';
import { isHistoricalOrder } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import StatusStepScreen from './StatusStepScreen';
import LiveArrivalCard from './LiveArrivalCard';
import ArrivalCheckInMap from '../shared/ArrivalCheckInMap';
import { REVISION_TEXT } from '../shared/notice-copy';
import { quotationToResend } from '../domain/order-view-models';

/** C04 — EN_ROUTE without an actionable quote. Read-only; never shows face evidence. */
export default function ArrivalStatusScreen() {
  const { snapshot } = useOrderSession();
  const value = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const verified = !!value && !isHistoricalOrder(value) && value.arrivalVerified === true;
  // Once the quote is approved the order stays EN_ROUTE until the technician starts the repair: say so, not "checking" again.
  const quotes = snapshot?.resources.quotations;
  const approved = quotes?.status === 'ready' && Array.isArray(quotes.data) && quotes.data.some((q) => String(q.status).toUpperCase() === 'APPROVED');
  if (verified && approved) return <StatusStepScreen title="Đã duyệt báo giá" stage={2} message="Bạn đã duyệt báo giá thành công. Kỹ thuật viên sẽ bắt đầu sửa chữa." />;
  // The old quote is closed and the new one is not here yet, so this step is shown: say why instead of "checking".
  if (verified && quotes?.status === 'ready' && Array.isArray(quotes.data) && quotationToResend(quotes.data.filter((q) => q.technicianId === value.technician?.id))) {
    return <StatusStepScreen title="Đang chờ báo giá mới" stage={2} message={REVISION_TEXT} />;
  }
  return verified
    ? (
      <StatusStepScreen title="Kỹ thuật viên đã tới nơi" stage={2} message="Kỹ thuật viên đang kiểm tra tại nhà bạn.">
        {value?.arrivalCheckIn ? <ArrivalCheckInMap who="customer" destination={value.destination ?? null} position={value.arrivalCheckIn} distanceMeters={value.arrivalCheckIn.distanceMeters} checkedInAt={value.arrivalCheckIn.checkedInAt} radiusMeters={value.geofenceRadiusMeters} /> : null}
      </StatusStepScreen>
    )
    : <StatusStepScreen title="Kỹ thuật viên đang đến" stage={1}>{value && !isHistoricalOrder(value) ? <LiveArrivalCard order={value} /> : null}</StatusStepScreen>;
}
