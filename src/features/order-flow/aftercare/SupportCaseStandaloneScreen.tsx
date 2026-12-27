import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, Text } from 'react-native';
import { useIsFocused, useNavigation, useRoute } from '@react-navigation/native';
import { supportCasesApi, type MySupportCase } from '../../../api/support-cases.api';
import { useAuthStore } from '../../../store/auth.store';
import { lightTheme as colors } from '../../../constants/theme';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { vnDateTimeString } from '../../../utils/vn-time';
import { caseStatusLabel, caseTypeLabel, supportCaseWaitingText } from './support-case-copy';
import SupportChatButton from './SupportChatButton';
import SupportCaseProgressPanel from './SupportCaseProgressPanel';
import { useSupportCaseLive } from './useSupportCaseLive';
import { generalCategoryLabel, isClosedStatus, supportStatusLabel } from '../../support/support-general';
import AssistedDraftCard from '../../support/AssistedDraftCard';

const SENT_NOTICE = {
  created: 'Đã gửi yêu cầu. FixHome sẽ trả lời ngay trong yêu cầu này; bạn sẽ nhận thông báo khi có tin mới.',
  replayed: 'Yêu cầu này đã được gửi trước đó.',
  reused: 'Bạn đã có khiếu nại đang mở cho đơn này. Ứng dụng mở lại khiếu nại đó.',
} as const;

/** What the case is about: a general case shows its group, an appeal only "Khiếu nại sau hủy" (E7), others their type. */
function caseKindText(item: MySupportCase): string {
  if (item.scope === 'GENERAL') return item.category ? `Hỗ trợ chung · ${generalCategoryLabel[item.category]}` : 'Hỗ trợ chung';
  if (item.scope === 'HISTORICAL_APPEAL') return 'Khiếu nại sau hủy';
  return caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ';
}

/** V6 MOB-02: `checking` = a read of the same case is running; the last copy stays on screen but no new action is offered. */
type Load = { status: 'loading' } | { status: 'ready'; item: MySupportCase } | { status: 'checking'; item: MySupportCase }
  | { status: 'denied' } | { status: 'error'; item: MySupportCase | null };
const kept = (load: Load) => (load.status === 'ready' || load.status === 'checking' || load.status === 'error' ? load.item : null);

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
  const sentNotice = route.params?.notice as keyof typeof SENT_NOTICE | undefined;
  const reader = useAuthStore((state) => state.user?.role) === 'technician' ? 'technician' as const : 'customer' as const;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  /** D2: each fresh read of the case also reads the booking draft again. */
  const [draftTick, setDraftTick] = useState(0);
  const asked = useRef(0);

  /** Resolves true once this case was read fresh, false when that read failed or was overtaken. */
  const reload = useCallback((): Promise<boolean> => {
    if (!caseId) return Promise.resolve(false);
    const mine = ++asked.current;
    // Locked from the moment the check starts (manual refresh, live update, foreground, coming back to the screen).
    setLoad((current) => { const item = kept(current); return item && item.id === caseId ? { status: 'checking', item } : current; });
    return supportCasesApi.getMine(caseId, { fresh: true }).then(
      (item) => {
        if (mine !== asked.current || item.id !== caseId) return false;
        setLoad({ status: 'ready', item });
        setDraftTick((tick) => tick + 1);
        return true;
      },
      (error) => {
        if (mine !== asked.current) return false;
        const status = Number((error as { response?: { status?: number } })?.response?.status) || 0;
        if ([401, 403, 404].includes(status)) setLoad({ status: 'denied' });
        // Keep the last copy of this case on screen, marked as not current.
        else setLoad((current) => ({ status: 'error', item: kept(current) }));
        return false;
      },
    );
  }, [caseId]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- first read of the case named by the route
  useEffect(() => { setLoad({ status: 'loading' }); void reload(); return () => { asked.current += 1; }; }, [reload]);
  useSupportCaseLive(caseId, reload, load.status !== 'denied');
  // Coming back to this screen (another screen was on top) reads the case again.
  const focused = useIsFocused();
  const wasFocused = useRef(focused);
  useEffect(() => {
    if (focused && !wasFocused.current && load.status !== 'denied') void reload();
    wasFocused.current = focused;
  }, [focused, load.status, reload]);

  const item = kept(load);
  const openOrder = item?.serviceOrderId
    ? () => navigation.navigate(reader === 'technician' ? 'TechnicianOrderDetail' : 'CustomerOrderDetail',
      { serviceOrderId: item.serviceOrderId, screen: 'SupportCaseDetail', params: { caseId: item.id } })
    : null;

  return <TaskScreenShell title="Chi tiết yêu cầu hỗ trợ" onBack={() => navigation.goBack()}
    secondary={{ label: 'Làm mới', disabled: !caseId, onPress: reload }}>
    {load.status === 'loading' ? <ReadOnlyNotice>Đang tải yêu cầu hỗ trợ…</ReadOnlyNotice> : null}
    {load.status === 'denied' ? <ReadOnlyNotice>Bạn không có quyền xem nội dung này.</ReadOnlyNotice> : null}
    {load.status === 'checking' ? <ReadOnlyNotice>Đang kiểm tra trạng thái mới… Thao tác mới tạm khóa.</ReadOnlyNotice> : null}
    {load.status === 'error' ? <ReadOnlyNotice>{item ? 'Chưa cập nhật được. Đang hiển thị nội dung lần đọc trước; hãy làm mới để thử lại.'
      : 'Không thể tải yêu cầu hỗ trợ. Vui lòng thử lại.'}</ReadOnlyNotice> : null}
    {/* The "sent" note belongs to the moment of sending: once the case is closed the result replaces it. */}
    {sentNotice && SENT_NOTICE[sentNotice] && !(item && isClosedStatus(item.status)) ? <ReadOnlyNotice tone={sentNotice === 'created' ? 'success' : 'info'}>{SENT_NOTICE[sentNotice]}</ReadOnlyNotice> : null}
    {item ? <Section title="Yêu cầu hỗ trợ">
      <DetailRow label="Mã yêu cầu" value={`#${item.id.slice(0, 8).toUpperCase()}`} />
      <DetailRow label="Tình trạng" value={item.scope && item.scope !== 'ORDER' ? supportStatusLabel(item.status, item.scope) : caseStatusLabel[item.status] || 'Chưa xác định'} />
      <DetailRow label="Đang chờ" value={supportCaseWaitingText(item)} />
      <DetailRow label="Loại hỗ trợ" value={caseKindText(item)} />
      {/* A general case keeps what the person typed in `reason` (the server leaves `description` empty): show it as the content. */}
      <DetailRow label={item.scope === 'GENERAL' ? 'Nội dung' : 'Lý do'} value={item.reason} />
      {item.scope !== 'GENERAL' || item.description ? <DetailRow label="Mô tả" value={item.description} /> : null}
      <DetailRow label="Lý do xử lý" value={item.resolutionReason} />
      <DetailRow label="Thời điểm xử lý" value={vnDateTimeString(item.resolvedAt)} />
      <SupportChatButton caseId={item.id} />
      {openOrder ? <Pressable testID="support-standalone-open-order" accessibilityRole="button" onPress={openOrder}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Mở đơn sửa chữa ›</Text>
      </Pressable> : null}
    </Section> : null}
    {/* D2: a booking draft FixHome prepared; possible on every case with a customer chat (27/12/2026), so not for an appeal. */}
    {item && reader === 'customer' && item.scope !== 'HISTORICAL_APPEAL'
      ? <AssistedDraftCard caseId={item.id} refreshKey={draftTick} /> : null}
    {/* N01/L03: a closed general case or appeal has no follow-up (E2); to ask again, send a new general request. */}
    {item && item.scope && item.scope !== 'ORDER' && isClosedStatus(item.status) ? <>
      <ReadOnlyNotice>{item.scope === 'GENERAL'
        ? 'Yêu cầu này đã đóng nên không gửi thêm tin được. Nếu vẫn cần hỗ trợ, hãy mở yêu cầu mới.'
        : 'Yêu cầu này đã đóng.'}</ReadOnlyNotice>
      {item.scope === 'GENERAL' ? <Pressable testID="support-standalone-new-general" accessibilityRole="button"
        onPress={() => navigation.navigate('SupportGeneralCreate', item.category ? { category: item.category } : undefined)}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Mở yêu cầu mới ›</Text>
      </Pressable> : null}
    </> : null}
    {/* 'other' is open to both roles on every order phase; the server checks again. */}
    {/* V5 P0: stays mounted on a failed read of the same case (kept copy, no new action), so the phase and command survive. */}
    {item ? <SupportCaseProgressPanel item={item} reader={reader} reload={reload} followUpTypes={['other']} current={load.status === 'ready'} /> : null}
  </TaskScreenShell>;
}
