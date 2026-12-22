import React from 'react';
import { paymentStatusLabel } from './payment-status-label';
import { Text } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { invoiceDisplayState } from './order-detail-view-models';
import { DetailRow, LineRow, ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';
import { formatVnd } from '../../../utils/format';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { backFromFlow } from '../navigation/resume-order';

function money(value: number | string) {
  return typeof value === 'number' ? formatVnd(value) : /^\d+(?:\.\d+)?$/.test(value) ? `${value} ₫` : 'Chưa có dữ liệu';
}

export default function InvoiceDetailScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const canRefresh = snapshot?.access === 'current' && !!key;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.invoice.status === 'loading';
  const current = snapshot?.access === 'current' && snapshot.order.status === 'ready' && !!key;
  useLoadUnloadedResources(snapshot, ['invoice'], loadResource);
  const history = snapshot?.access === 'historical' && key?.role === 'technician';
  const state = current && snapshot ? invoiceDisplayState(snapshot.resources.invoice) : null;
  return <TaskScreenShell title="Hóa đơn" onBack={() => backFromFlow(navigation)}
    secondary={{ label: 'Làm mới dữ liệu', testID: 'readonly-detail-refresh', disabled: !canRefresh || refreshing,
      onPress: () => { if (canRefresh && !refreshing) void refresh('manual'); } }}>
    {history && <ReadOnlyNotice>Hóa đơn không được tải cho đơn lịch sử.</ReadOnlyNotice>}
    {!current && !history && <ReadOnlyNotice>Hóa đơn chỉ tải sau khi quyền xem đơn hiện tại được xác minh.</ReadOnlyNotice>}
    {state?.kind === 'loading' && <ReadOnlyNotice>Đang tải hóa đơn…</ReadOnlyNotice>}
    {state?.kind === 'unavailable' && <ReadOnlyNotice>Chưa xác minh được hóa đơn. Không thể suy ra rằng hóa đơn không tồn tại.</ReadOnlyNotice>}
    {state?.kind === 'absent' && <ReadOnlyNotice>Máy chủ xác nhận đơn hiện chưa có hóa đơn.</ReadOnlyNotice>}
    {state?.kind === 'invoice' && <>
      <Section title="Hóa đơn">
        <DetailRow label="Mã hóa đơn" value={`#${state.invoice.id.slice(0, 8).toUpperCase()}`} />
        <DetailRow label="Tổng tiền do máy chủ trả về" value={money(state.total)} />
        {state.invoice.voucherDiscount !== undefined && state.invoice.amountDue !== undefined && <>
          <DetailRow label="Giảm voucher" value={`-${formatVnd(state.invoice.voucherDiscount)}`} />
          <DetailRow label={String(state.paymentStatus).toUpperCase() === 'PAID' ? 'Thực trả' : 'Cần trả'} value={formatVnd(state.invoice.amountDue)} />
        </>}
        <DetailRow label="Trạng thái thanh toán" value={paymentStatusLabel(state.paymentStatus)} />
      </Section>
      {state.invoice.items === undefined && <Text style={{ color: colors.textSecondary, paddingVertical: spacing.md }}>Hóa đơn cũ chưa có danh sách dòng hàng.</Text>}
      {state.invoice.items && state.invoice.items.length > 0 && (() => {
        const items = state.invoice.items!;
        const isLabor = (type?: string) => String(type ?? '').toLowerCase() === 'labor';
        const labor = items.filter(item => isLabor(item.type));
        const parts = items.filter(item => !isLabor(item.type));
        return <>
          {labor.length > 0 && <Section title="Tiền công">
            {labor.map((item, i) => <LineRow key={item.id} name={item.description} detail={`Số lượng ${item.quantity}`} value={money(item.lineTotal)} last={i === labor.length - 1} />)}
            {state.invoice.laborTotal !== undefined && <DetailRow label="Tổng tiền công" value={money(state.invoice.laborTotal)} />}
          </Section>}
          {parts.length > 0 && <Section title="Linh kiện">
            {parts.map((item, i) => <LineRow key={item.id} name={item.description} detail={`Số lượng ${item.quantity}`} value={money(item.lineTotal)} last={i === parts.length - 1} />)}
            {state.invoice.partsTotal !== undefined && <DetailRow label="Tổng linh kiện" value={money(state.invoice.partsTotal)} />}
          </Section>}
        </>;
      })()}
    </>}
  </TaskScreenShell>;
}
