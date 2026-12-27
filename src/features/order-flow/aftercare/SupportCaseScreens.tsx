import React, { useCallback, useEffect, useState } from 'react';
import { Pressable, Text, TextInput } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { SUPPORT_ACCESS_DENIED_MESSAGE, type SupportDraft } from './support-controller';
import { useOrderSupport } from './useOrderSupport';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../shared/TaskScreenShell';
import { vnDateTimeString } from '../../../utils/vn-time';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { caseStatusLabel, caseTypeLabel, supportCaseWaitingText } from './support-case-copy';
import SupportChatButton from './SupportChatButton';
import SupportCaseProgressPanel from './SupportCaseProgressPanel';
import { useSupportCaseLive } from './useSupportCaseLive';
import { useAuthStore } from '../../../store/auth.store';
import type { MySupportCase } from '../../../api/support-cases.api';
import AssistedDraftCard from '../../support/AssistedDraftCard';

const input = { minHeight: 52, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: spacing.md, color: colors.text, backgroundColor: colors.surface, textAlignVertical: 'top' as const };
const row = { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: spacing.md, justifyContent: 'center' as const, backgroundColor: colors.surface };
const rowText = { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' as const };
const phaseBusy = (phase: string) => ['verifying', 'submitting'].includes(phase);
const phaseLocked = (phase: string) => ['verifying', 'confirming', 'submitting', 'unknown'].includes(phase);
/** A new check may start from here: nothing pending, a known not-sent or refused attempt, or a denial the next check reads again. */
const phaseRetryable = (phase: string) => ['idle', 'failed-known', 'denied'].includes(phase);

export function SupportCaseListScreen() {
  const navigation = useNavigation<any>(); const { controller, state, allowedTypes } = useOrderSupport();
  // loadList is dropped while verify() holds the controller or the order context is not ready yet; retry when either changes, else the list stays "unloaded" forever.
  useEffect(() => { if (state.list.status === 'unloaded') void controller.loadList(); }, [controller, state.list.status, state.phase, allowedTypes.length]);
  const rows = state.list.status === 'ready' ? state.list.data : [];
  return <TaskScreenShell title="Hỗ trợ đơn sửa chữa" onBack={() => navigation.goBack()} primary={{ label: 'Tạo yêu cầu hỗ trợ', onPress: () => navigation.navigate('SupportCreate') }} secondary={{ label: 'Làm mới', disabled: state.phase === 'verifying', onPress: () => void controller.loadList() }}>
    {state.list.status === 'loading' || state.list.status === 'unloaded' ? <ReadOnlyNotice>Đang tải danh sách yêu cầu hỗ trợ…</ReadOnlyNotice> : null}
    {state.list.status === 'error' ? <ReadOnlyNotice>Chưa tải được danh sách. Hãy làm mới để thử lại.</ReadOnlyNotice> : null}
    {state.list.status === 'ready' && rows.length === 0 ? <ReadOnlyNotice>Chưa có yêu cầu hỗ trợ cho đơn này.</ReadOnlyNotice> : null}
    {rows.map(item => <Pressable key={item.id} testID={`support-case-${item.id}`} accessibilityRole="button" accessibilityLabel={`Mở yêu cầu hỗ trợ, trạng thái ${caseStatusLabel[item.status] || 'chưa xác định'}`} onPress={() => navigation.navigate('SupportCaseDetail', { caseId: item.id })} style={row}>
      <Text style={rowText}>{caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ'} · {caseStatusLabel[item.status] || 'Chưa xác định'} ›</Text>
    </Pressable>)}
    {/* V4b M3: further pages are merged by id; a failed page keeps what is shown. */}
    {state.list.status === 'ready' && state.listTotal !== null && state.listPage * 100 < state.listTotal ? <Pressable testID="support-cases-more"
      accessibilityRole="button" disabled={state.listMore === 'loading'} accessibilityState={{ disabled: state.listMore === 'loading', busy: state.listMore === 'loading' }}
      onPress={() => void controller.loadMore()} style={row}>
      <Text style={rowText}>{state.listMore === 'loading' ? 'Đang tải thêm…' : state.listMore === 'error' ? 'Chưa tải được. Thử lại' : `Tải thêm (${rows.length}/${state.listTotal})`}</Text>
    </Pressable> : null}
    {state.message ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
  </TaskScreenShell>;
}

export function SupportCaseCreateScreen() {
  const navigation = useNavigation<any>(); const { controller, state, allowedTypes } = useOrderSupport();
  const [caseType, setCaseType] = useState<SupportDraft['caseType'] | null>(null); const [reason, setReason] = useState(''); const [description, setDescription] = useState(''); const [urgent, setUrgent] = useState(false);
  const confirmed = !!state.confirmation; const busy = phaseBusy(state.phase); const locked = phaseLocked(state.phase) || confirmed; const can = !!caseType && allowedTypes.includes(caseType);
  useEffect(() => {
    if (state.phase === 'resolved' && state.detail.status === 'ready') navigation.replace('SupportCaseDetail', { caseId: state.detail.data.id });
  }, [navigation, state.phase, state.detail]);
  const submit = () => { if (!caseType) return; void controller.prepare({ caseType, reason: reason.trim(), ...(description.trim() ? { description: description.trim() } : {}), isUrgent: urgent }); };
  return <TaskScreenShell title="Tạo yêu cầu hỗ trợ" onBack={() => { controller.cancelConfirmation(); navigation.goBack(); }} primary={!confirmed && state.phase === 'unknown'
    // An unclear send is read back on demand, not only when the order screen regains focus.
    ? { label: 'Kiểm tra lại', accessibilityHint: 'Đọc lại kết quả gửi yêu cầu hỗ trợ từ máy chủ', onPress: () => void controller.verify() }
    : { label: confirmed ? busy ? 'Đang gửi…' : 'Xác nhận gửi' : busy ? 'Đang kiểm tra…' : 'Kiểm tra yêu cầu', disabled: confirmed ? busy : locked || !phaseRetryable(state.phase) || !can || reason.trim().length < 1, accessibilityHint: !can ? 'Chọn một loại hỗ trợ được phép cho trạng thái hiện tại' : 'Kiểm tra điều kiện và xác nhận trước khi gửi', onPress: confirmed ? () => void controller.submitConfirmation() : submit }} secondary={{ label: confirmed ? 'Sửa nội dung' : 'Quay lại', disabled: busy, onPress: () => { if (confirmed) controller.cancelConfirmation(); else { controller.cancelConfirmation(); navigation.goBack(); } } }}>
    <Text style={{ color: colors.text, fontSize: 18, fontWeight: '700' }}>Chọn nội dung cần hỗ trợ</Text>
    {allowedTypes.length === 0 ? <ReadOnlyNotice>Hiện chưa có loại hỗ trợ phù hợp với trạng thái đơn.</ReadOnlyNotice> : allowedTypes.map(value => <Pressable key={value} disabled={locked} accessibilityRole="radio" accessibilityState={{ checked: caseType === value, disabled: locked }} onPress={() => setCaseType(value)} style={[row, caseType === value && { borderColor: colors.primaryStrong, backgroundColor: '#EAF1FE' }, locked && { opacity: 0.6 }]}><Text style={rowText}>{caseTypeLabel[value] || 'Yêu cầu hỗ trợ'}</Text></Pressable>)}
    <Text style={label}>Lý do</Text><TextInput accessibilityLabel="Lý do hỗ trợ" value={reason} editable={!locked} onChangeText={setReason} maxLength={2000} multiline style={[input, { minHeight: 90 }]} />
    <Text style={label}>Mô tả thêm (không bắt buộc)</Text><TextInput accessibilityLabel="Mô tả thêm" value={description} editable={!locked} onChangeText={setDescription} maxLength={5000} multiline style={[input, { minHeight: 120 }]} />
    <Pressable accessibilityRole="checkbox" disabled={locked} accessibilityState={{ checked: urgent, disabled: locked }} onPress={() => setUrgent(value => !value)} style={[row, locked && { opacity: 0.6 }]}><Text style={label}>{urgent ? '✓ ' : ''}Cần được xem sớm</Text></Pressable>
    {state.message ? <ReadOnlyNotice>{state.message}</ReadOnlyNotice> : null}
  </TaskScreenShell>;
}

export function SupportCaseDetailScreen() {
  const navigation = useNavigation<any>(); const route = useRoute<any>(); const { controller, state, allowedTypes } = useOrderSupport(); const id = route.params?.caseId as string | undefined;
  // Opened straight from a notification the order context may not be ready yet, and loadDetail drops the read; ask again once it is.
  // V6 MOB-01: after an official 403/404 the controller purges; the screen does not read again on its own (no loop).
  const denied = state.message === SUPPORT_ACCESS_DENIED_MESSAGE;
  useEffect(() => { if (id && !denied && state.detail.status === 'unloaded') void controller.loadDetail(id); }, [controller, id, denied, state.detail.status, state.phase, allowedTypes.length]);
  useEffect(() => () => controller.invalidatePresentation(), [controller, id]);
  const reader = useAuthStore(s => s.user?.role) === 'technician' ? 'technician' as const : 'customer' as const;
  // V3 B04: a live update, the app returning or a reconnect reads this case again (fresh GET of this case only).
  const reload = useCallback(() => { if (id) void controller.loadDetail(id); }, [controller, id]);
  useSupportCaseLive(id, reload);
  // While a reload runs or after it fails, keep the last verified copy of this same case on screen, marked as not current.
  const [kept, setKept] = useState<MySupportCase | null>(null);
  const ready = state.detail.status === 'ready' && state.detail.data.id === id ? state.detail.data : null;
  /** Each fresh read of the case also reads its booking draft again. */
  const [draftTick, setDraftTick] = useState(0);
  if (ready && ready !== kept) { setKept(ready); setDraftTick((tick) => tick + 1); }
  // No longer allowed: the kept copy and its chat entry go; only a network error keeps a read-only copy.
  if (denied && kept) setKept(null);
  const item = denied ? null : ready ?? (kept && kept.id === id ? kept : null);
  const stale = !ready && !!item;
  const followUpTypes = allowedTypes.filter(type => type !== 'technician_replacement');
  // The panel's own reload says whether a fresh copy of this case arrived, so a failed read ends "checking" as stale.
  const panelReload = useCallback(async () => {
    if (!id) return false;
    await controller.loadDetail(id);
    const now = controller.getState();
    return now.detail.status === 'ready' && now.detail.data.id === id;
  }, [controller, id]);
  return <TaskScreenShell title="Chi tiết yêu cầu hỗ trợ" onBack={() => navigation.goBack()} secondary={{ label: 'Làm mới', disabled: !id || state.phase === 'verifying', onPress: reload }}>
    {!item && (state.detail.status === 'loading' || state.detail.status === 'unloaded') ? <ReadOnlyNotice>Đang xác minh yêu cầu hỗ trợ…</ReadOnlyNotice> : null}
    {denied ? <><ReadOnlyNotice>Bạn không còn quyền xem yêu cầu hỗ trợ này.</ReadOnlyNotice>
      <Pressable testID="support-detail-denied-list" accessibilityRole="button" onPress={() => navigation.navigate('SupportCases')} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.primaryStrong, fontSize: 15, fontWeight: '600' }}>Về danh sách yêu cầu ›</Text>
      </Pressable></> : null}
    {!item && !denied && state.detail.status === 'error' ? <ReadOnlyNotice>Không thể xác minh yêu cầu này. Hãy mở từ danh sách của bạn và thử làm mới.</ReadOnlyNotice> : null}
    {stale && state.detail.status === 'loading' ? <ReadOnlyNotice>Đang kiểm tra trạng thái mới… Thao tác mới tạm khóa.</ReadOnlyNotice> : null}
    {stale && state.detail.status === 'error' ? <ReadOnlyNotice>Chưa cập nhật được. Đang hiển thị nội dung lần đọc trước; hãy làm mới để thử lại.</ReadOnlyNotice> : null}
    {item ? <Section title="Yêu cầu hỗ trợ">
      <DetailRow label="Tình trạng" value={caseStatusLabel[item.status] || 'Chưa xác định'} /><DetailRow label="Đang chờ" value={supportCaseWaitingText(item)} /><DetailRow label="Loại hỗ trợ" value={caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ'} /><DetailRow label="Lý do" value={item.reason} /><DetailRow label="Mô tả" value={item.description} /><DetailRow label="Hạn phản hồi" value={vnDateTimeString(item.respondBy)} /><DetailRow label="Lý do xử lý" value={item.resolutionReason} /><DetailRow label="Thời điểm xử lý" value={vnDateTimeString(item.resolvedAt)} />
      <SupportChatButton caseId={item.id} />
    </Section> : null}
    {item && reader === 'customer' ? <AssistedDraftCard caseId={item.id} refreshKey={draftTick} /> : null}
    {/* V5 P0: mounted for every copy of this case (fresh or kept), so an action in flight keeps its phase and command. */}
    {item ? <SupportCaseProgressPanel item={item} reader={reader} reload={panelReload} followUpTypes={followUpTypes} current={!stale} /> : null}
  </TaskScreenShell>;
}

const label = { color: colors.text, fontSize: 15, lineHeight: 22 };
