import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { supportCasesApi, type MySupportCase } from '../../../api/support-cases.api';
import { useAuthStore } from '../../../store/auth.store';
import { lightTheme as colors } from '../../../constants/theme';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { caseStatusLabel, caseTypeLabel, supportCaseWaitingText } from './support-case-copy';
import SupportChatButton from './SupportChatButton';
import SupportCaseProgressPanel from './SupportCaseProgressPanel';
import { useSupportCaseLive } from './useSupportCaseLive';

type Load = { status: 'loading' } | { status: 'ready'; item: MySupportCase } | { status: 'denied' } | { status: 'error'; item: MySupportCase | null };

/**
 * One support case opened by its id alone (V3 B04, S13): a notification or a follow-up for a case without an order the
 * reader can open (a booking not yet turned into an order, a technician who was replaced). It reads only
 * `GET /support/cases/mine/:id`, so it shows exactly what the server lets this reader see and never widens access to the
 * order. A late answer for another case is dropped; the navigator remounts on an account change.
 */
export default function SupportCaseStandaloneScreen() {
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const caseId = String(route.params?.caseId ?? '');
  const reader = useAuthStore((state) => state.user?.role) === 'technician' ? 'technician' as const : 'customer' as const;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const asked = useRef(0);

  /** Resolves true once this case was read fresh, false when that read failed or was overtaken. */
  const reload = useCallback((): Promise<boolean> => {
    if (!caseId) return Promise.resolve(false);
    const mine = ++asked.current;
    return supportCasesApi.getMine(caseId, { fresh: true }).then(
      (item) => {
        if (mine !== asked.current || item.id !== caseId) return false;
        setLoad({ status: 'ready', item });
        return true;
      },
      (error) => {
        if (mine !== asked.current) return false;
        const status = Number((error as { response?: { status?: number } })?.response?.status) || 0;
        if ([401, 403, 404].includes(status)) setLoad({ status: 'denied' });
        // Keep the last copy of this case on screen, marked as not current.
        else setLoad((current) => ({ status: 'error', item: current.status === 'ready' || current.status === 'error' ? current.item : null }));
        return false;
      },
    );
  }, [caseId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- first read of the case named by the route
  useEffect(() => { setLoad({ status: 'loading' }); void reload(); return () => { asked.current += 1; }; }, [reload]);
  useSupportCaseLive(caseId, reload, load.status !== 'denied');

  const item = load.status === 'ready' ? load.item : load.status === 'error' ? load.item : null;
  const openOrder = item?.serviceOrderId
    ? () => navigation.navigate(reader === 'technician' ? 'TechnicianOrderDetail' : 'CustomerOrderDetail',
      { serviceOrderId: item.serviceOrderId, screen: 'SupportCaseDetail', params: { caseId: item.id } })
    : null;

  return <TaskScreenShell title="Chi tiết yêu cầu hỗ trợ" onBack={() => navigation.goBack()}
    secondary={{ label: 'Làm mới', disabled: !caseId, onPress: reload }}>
    {load.status === 'loading' ? <ReadOnlyNotice>Đang tải yêu cầu hỗ trợ…</ReadOnlyNotice> : null}
    {load.status === 'denied' ? <ReadOnlyNotice>Bạn không có quyền xem nội dung này.</ReadOnlyNotice> : null}
    {load.status === 'error' ? <ReadOnlyNotice>{item ? 'Chưa cập nhật được. Đang hiển thị nội dung lần đọc trước; hãy làm mới để thử lại.'
      : 'Không thể tải yêu cầu hỗ trợ. Vui lòng thử lại.'}</ReadOnlyNotice> : null}
    {item ? <Section title="Yêu cầu hỗ trợ">
      <DetailRow label="Tình trạng" value={caseStatusLabel[item.status] || 'Chưa xác định'} />
      <DetailRow label="Đang chờ" value={supportCaseWaitingText(item)} />
      <DetailRow label="Loại hỗ trợ" value={caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ'} />
      <DetailRow label="Lý do" value={item.reason} />
      <DetailRow label="Mô tả" value={item.description} />
      <DetailRow label="Lý do xử lý" value={item.resolutionReason} />
      <DetailRow label="Thời điểm xử lý" value={item.resolvedAt} />
      <SupportChatButton caseId={item.id} />
      {openOrder ? <Pressable testID="support-standalone-open-order" accessibilityRole="button" onPress={openOrder}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Mở đơn sửa chữa ›</Text>
      </Pressable> : null}
    </Section> : null}
    {/* 'other' is open to both roles on every order phase; the server checks again. */}
    {/* V5 P0: stays mounted on a failed read of the same case (kept copy, no new action), so the phase and command survive. */}
    {item ? <SupportCaseProgressPanel item={item} reader={reader} reload={reload} followUpTypes={['other']} current={load.status === 'ready'} /> : null}
  </TaskScreenShell>;
}
