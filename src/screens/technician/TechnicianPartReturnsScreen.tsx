import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Modal,
  RefreshControl,
  ScrollView,
  StatusBar,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { AlertTriangle, ChevronRight, Clock, PackageCheck, PackageOpen, ShieldAlert, X } from 'lucide-react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../../constants/keyboard';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import {
  canDeclareMoreQty,
  createIdempotencyKey,
  isPartReturnsUnavailableError,
  partReturnsApi,
  type PartCustodyReturnRecord,
  type PartReturnConditionType,
  type PartReturnRequestRecord,
  type TechnicianRestrictionStatus,
} from '../../api/part-requests.api';
import { technicianWarrantyApi, type TechnicianWarrantyClaim } from '../../api/technician-warranty.api';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import { openOrResume } from '../../features/order-flow/navigation/resume-order';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import BackButton from '../../components/BackButton';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';
import { filterPartReturns, groupPartReturns, openReturnGroup, type PartReturnFilter } from './technician-part-returns';
import PillText from '../../components/PillText';

type Nav = NativeStackNavigationProp<RootStackParamList>;
type Load = 'loading' | 'ready' | 'error' | 'unavailable';

const VN_DAY_MONTH = { day: '2-digit', month: '2-digit' } as const;
const FILTERS: { key: PartReturnFilter; label: string }[] = [
  { key: 'all', label: 'Tất cả' },
  { key: 'declare', label: 'Cần khai trả' },
  { key: 'waiting', label: 'Chờ quản lý nhận' },
];

const REQUEST_STATUS_TEXT: Record<PartReturnRequestRecord['status'], { label: string; tone: 'warning' | 'success' | 'info' | 'danger' }> = {
  PENDING: { label: 'Chờ SM xác nhận', tone: 'warning' },
  ACCEPTED: { label: 'Nhận đủ', tone: 'success' },
  PARTIALLY_ACCEPTED: { label: 'Nhận một phần', tone: 'info' },
  REJECTED: { label: 'Từ chối nhận', tone: 'danger' },
};

const CONDITION_OPTIONS: { key: PartReturnConditionType; label: string }[] = [
  { key: 'GOOD', label: 'Nguyên vẹn' },
  { key: 'SCRATCHED', label: 'Trầy xước / bóc hộp' },
  { key: 'DAMAGED', label: 'Hư hỏng / lỗi' },
];

/** When a faulty warranty part is due back, read once when loaded so rendering stays pure. */
function faultyDue(claim: TechnicianWarrantyClaim, now: number) {
  const request = claim.partRequest, due = request?.faultyReturnDueAt;
  if (request?.faultyReturnChargedAt) return { text: 'Quá hạn, đã bị trừ ví', late: true };
  if (due && Date.parse(due) < now) return { text: 'Đã quá hạn nộp', late: true };
  return { text: due ? `Hạn nộp ${vnDateTimeString(due)}` : 'Chưa có hạn nộp', late: false };
}

/** Every FixHome part the technician still owes back, lightweight return declaration & history. */
export default function TechnicianPartReturnsScreen() {
  const { colors, isDark } = useAppTheme();
  const styles = getStyles(colors);
  const insets = useSafeAreaInsets();
  const navigation = useNavigation<Nav>();
  const [records, setRecords] = useState<PartCustodyReturnRecord[]>([]);
  const [submittedRequests, setSubmittedRequests] = useState<PartReturnRequestRecord[]>([]);
  const [restriction, setRestriction] = useState<TechnicianRestrictionStatus | null>(null);
  const [state, setState] = useState<Load>('loading');
  const [refreshing, setRefreshing] = useState(false);
  const [filter, setFilter] = useState<PartReturnFilter>('all');

  // Lightweight return declaration modal state (no QR required)
  const [declareTarget, setDeclareTarget] = useState<PartCustodyReturnRecord | null>(null);
  const [declareQtyText, setDeclareQtyText] = useState('1');
  const [declareCondition, setDeclareCondition] = useState<PartReturnConditionType>('GOOD');
  const [declareNote, setDeclareNote] = useState('');
  const [submittingDeclare, setSubmittingDeclare] = useState(false);

  const load = useCallback(async () => {
    try {
      const [mineList, requestsList, restrictionData] = await Promise.all([
        partReturnsApi.getMine(),
        partReturnsApi.getReturnRequests?.({ pageSize: 30 }).catch(() => []) ?? Promise.resolve([]),
        partReturnsApi.getMyRestrictions?.().catch(() => null) ?? Promise.resolve(null),
      ]);
      setRecords(mineList);
      setSubmittedRequests(requestsList);
      setRestriction(restrictionData);
      setState('ready');
    } catch (err) {
      setState(isPartReturnsUnavailableError(err) ? 'unavailable' : 'error');
    } finally {
      setRefreshing(false);
    }
  }, []);

  // Faulty parts of warranty claims are not in the custody ledger, so they are listed here too; handing one in is done on the claim.
  const [faulty, setFaulty] = useState<{ claim: TechnicianWarrantyClaim; due: { text: string; late: boolean } }[]>([]);
  const loadFaulty = useCallback(async () => {
    try {
      const { data } = await technicianWarrantyApi.listMine({ pageSize: 100 });
      const now = Date.now();
      setFaulty(data
        .filter(c => c.partRequest && ['received', 'completed'].includes(String(c.partRequest.status).toLowerCase()) && !c.partRequest.faultyReturnedAt)
        .sort((x, y) => (x.partRequest?.faultyReturnDueAt ?? '9').localeCompare(y.partRequest?.faultyReturnDueAt ?? '9'))
        .map(claim => ({ claim, due: faultyDue(claim, now) })));
    } catch { /* the ledger still works; the next visit or change reads again */ }
  }, []);
  useFocusEffect(useCallback(() => { void load(); void loadFaulty(); }, [load, loadFaulty]));
  useLiveRefresh(['order:updated'], () => { void loadFaulty(); }, undefined, { pollMs: 60_000 });
  // The manager received a return or a part moved: the list follows without a pull (PO 22/11/2026).
  useLiveRefresh(['order:updated'], (batch) => { if (batch.resync || !batch.kinds || batch.kinds.includes('part')) void load(); });

  const pendingByCustodyItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const req of submittedRequests) {
      if (req.status === 'PENDING') {
        map.set(req.partRequestItemId, (map.get(req.partRequestItemId) ?? 0) + req.declaredQty);
      }
    }
    return map;
  }, [submittedRequests]);

  // Web's formula (outstanding minus what the ledger already shows declared) minus requests still waiting for the SM, which are not in the ledger yet.
  const maxDeclarable = useCallback((row: PartCustodyReturnRecord) =>
    Math.max(0, canDeclareMoreQty(row) - (pendingByCustodyItem.get(row.partRequestItemId) ?? 0)), [pendingByCustodyItem]);

  const openDeclareModal = (row: PartCustodyReturnRecord) => {
    const avail = maxDeclarable(row);
    if (avail <= 0) return;
    setDeclareTarget(row);
    setDeclareQtyText(String(avail));
    setDeclareCondition('GOOD');
    setDeclareNote('');
  };

  const handleSubmitDeclare = async () => {
    if (!declareTarget || submittingDeclare) return;
    const avail = maxDeclarable(declareTarget);
    const qty = Number(declareQtyText.replace(/\D/g, ''));
    if (!Number.isInteger(qty) || qty < 1 || qty > avail) {
      Alert.alert('Số lượng không hợp lệ', `Vui lòng nhập số nguyên từ 1 đến ${avail}.`);
      return;
    }
    setSubmittingDeclare(true);
    try {
      await partReturnsApi.submitReturnRequest({
        partRequestId: declareTarget.partRequestId,
        partRequestItemId: declareTarget.partRequestItemId,
        quantity: qty,
        condition: declareCondition,
        ...(declareNote.trim() ? { note: declareNote.trim() } : {}),
        idempotencyKey: createIdempotencyKey('mob-ret'),
      });
      setDeclareTarget(null);
      Alert.alert('Đã gửi khai báo', 'Quản lý dịch vụ sẽ kiểm tra thực tế và xác nhận yêu cầu hoàn trả của bạn.');
      void load();
    } catch (err) {
      if ((err as { response?: { status?: number } } | null)?.response?.status === 409) {
        void load();
        Alert.alert('Số liệu đã thay đổi', 'Đã tải lại số liệu mới nhất, vui lòng kiểm tra lại số lượng.');
        return;
      }
      Alert.alert('Chưa gửi được', extractApiErrorMessage(err, 'Không thể gửi khai báo hoàn trả. Vui lòng thử lại.'));
    } finally {
      setSubmittingDeclare(false);
    }
  };

  const groups = useMemo(() => groupPartReturns(records), [records]);
  const shown = useMemo(() => filterPartReturns(groups, filter), [groups, filter]);
  const owedTotal = groups.reduce((sum, g) => sum + g.owedQty, 0);
  const count = (key: PartReturnFilter) => filterPartReturns(groups, key).length;
  const emptyAll = state === 'ready' && groups.length === 0 && faulty.length === 0 && submittedRequests.length === 0;
  const emptyFilter = state === 'ready' && groups.length > 0 && shown.length === 0;

  return (
    <SafeAreaView style={styles.safeArea} edges={['top']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />
      <View style={styles.header}>
        <BackButton />
        <Text style={styles.headerTitle} accessibilityRole="header">Linh kiện cần trả</Text>
        <View style={styles.headerSpacer} />
      </View>

      {state === 'ready' && groups.length > 0 && (
        <View style={styles.filterBar}>
          <Text style={styles.summary} accessibilityLiveRegion="polite">
            {`${owedTotal} linh kiện cần trả về kho · ${groups.length} đơn`}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {FILTERS.map(({ key, label }) => {
              const active = filter === key;
              return (
                <TouchableOpacity
                  key={key}
                  style={[styles.chip, active && styles.chipActive]}
                  onPress={() => setFilter(key)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  accessibilityLabel={`${label}, ${count(key)} đơn`}
                >
                  <PillText style={active ? styles.chipTextActive : styles.chipText}>{`${label} (${count(key)})`}</PillText>
                </TouchableOpacity>
              );
            })}
          </ScrollView>
        </View>
      )}

      {state === 'loading' ? (
        <View style={styles.skeletonWrap}><CustomerSkeleton variant="notification" /></View>
      ) : (
        <ScrollView
          style={styles.container}
          contentContainerStyle={[styles.content, shown.length === 0 && faulty.length === 0 && submittedRequests.length === 0 && styles.contentCenter, { paddingBottom: 32 + Math.max(insets.bottom, 16) }]}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); void load(); }} colors={[colors.primaryStrong]} />}
          showsVerticalScrollIndicator={false}
        >
          {restriction?.restricted && (
            <View style={[styles.restrictionBox, { backgroundColor: colors.tone.danger.bg, borderColor: colors.error }]} accessibilityRole="alert">
              <ShieldAlert size={20} color={colors.tone.danger.fg} strokeWidth={1.8} />
              <View style={styles.flex1}>
                <Text style={[styles.restrictionTitle, { color: colors.tone.danger.text }]}>
                  Đang tạm hạn chế nhận đơn mới & rút tiền
                </Text>
                <Text style={[styles.restrictionDesc, { color: colors.tone.danger.text }]}>
                  {restriction.blockReasons[0] || 'Có linh kiện quá hạn chưa hoàn trả.'} Các đơn đang thực hiện và số dư ví không bị ảnh hưởng.
                </Text>
              </View>
            </View>
          )}

          {state === 'error' && (
            <View style={styles.emptyBox}>
              <AlertTriangle size={56} color={colors.error} strokeWidth={1.5} />
              <Text style={styles.emptyTitle} accessibilityRole="header">Không thể tải danh sách</Text>
              <Text style={styles.emptyDesc}>Kiểm tra kết nối rồi thử lại.</Text>
              <TouchableOpacity style={styles.textBtn} onPress={() => { setState('loading'); void load(); }} accessibilityRole="button" accessibilityLabel="Thử tải lại linh kiện cần trả">
                <Text style={styles.textBtnLabel}>Thử lại</Text>
              </TouchableOpacity>
            </View>
          )}
          {state === 'unavailable' && (
            <View style={styles.emptyBox}>
              <PackageOpen size={56} color={colors.muted} strokeWidth={1.5} />
              <Text style={styles.emptyTitle} accessibilityRole="header">Chưa mở tính năng trả linh kiện</Text>
              <Text style={styles.emptyDesc}>Khi được bật, linh kiện bạn còn giữ sẽ hiển thị tại đây.</Text>
            </View>
          )}
          {emptyAll && (
            <View style={styles.emptyBox}>
              <PackageCheck size={56} color={colors.muted} strokeWidth={1.5} />
              <Text style={styles.emptyTitle} accessibilityRole="header">Bạn không còn linh kiện nào cần trả</Text>
              <Text style={styles.emptyDesc}>Linh kiện dư sau khi sửa xong sẽ hiển thị tại đây để bạn khai trả.</Text>
            </View>
          )}
          {emptyFilter && (
            <View style={styles.emptyBox}>
              <PackageCheck size={56} color={colors.muted} strokeWidth={1.5} />
              <Text style={styles.emptyTitle} accessibilityRole="header">Không có đơn nào trong mục này</Text>
            </View>
          )}

          {faulty.length > 0 && (
            <View style={styles.faultyBox} testID="faulty-warranty-returns">
              <Text style={styles.faultyTitle} accessibilityRole="header">{`Linh kiện hỏng cần nộp (bảo hành) · ${faulty.length}`}</Text>
              {faulty.map(({ claim, due }) => {
                return (
                  <TouchableOpacity
                    key={claim.id}
                    style={styles.faultyRow}
                    testID={`faulty-return-${claim.id}`}
                    onPress={() => navigation.navigate('TechnicianWarrantyTask', { claimId: claim.id })}
                    activeOpacity={0.85}
                    accessibilityRole="button"
                    accessibilityLabel={`Đơn ${claim.order.code}, ${due.text}. Mở yêu cầu bảo hành để nộp linh kiện hỏng`}
                  >
                    <View style={styles.flex1}>
                      <Text style={styles.code}>{`#${claim.order.code}`}</Text>
                      <Text style={[styles.meta, due.late && { color: colors.error, fontWeight: '600' }]}>{due.text}</Text>
                    </View>
                    <ChevronRight size={iconSize.md} color={colors.primaryStrong} strokeWidth={iconStroke} />
                  </TouchableOpacity>
                );
              })}
            </View>
          )}

          {shown.map((group) => {
            const tone = colors.tone[group.needsDeclare ? 'warning' : 'info'];
            const state2 = group.needsDeclare ? 'Cần khai trả' : 'Chờ quản lý nhận';
            const dueItem = group.rows.find((r) => Boolean(r.returnDueAt));
            const anyOverdue = group.rows.some((r) => Boolean(r.isOverdue));
            return (
              <View key={group.orderId} style={styles.card}>
                <TouchableOpacity
                  style={styles.cardHead}
                  onPress={() => openOrResume([group.orderId], () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: group.orderId, screen: 'PartsLifecycle' }))}
                  activeOpacity={0.85}
                  accessibilityRole="button"
                  accessibilityLabel={`Đơn ${group.label}, ${state2}, còn ${group.owedQty} linh kiện. Mở để xem đơn`}
                >
                  <View style={styles.flex1}>
                    <View style={styles.codeRow}>
                      <Text style={styles.code}>{group.label}</Text>
                      <View style={[styles.badge, { backgroundColor: tone.bg }]}>
                        <PillText style={[styles.badgeText, { color: tone.text }]}>{state2}</PillText>
                      </View>
                      {anyOverdue && (
                        <View style={[styles.badge, { backgroundColor: colors.tone.danger.bg }]}>
                          <PillText style={[styles.badgeText, { color: colors.tone.danger.text }]}>Quá hạn</PillText>
                        </View>
                      )}
                    </View>
                    <Text style={styles.meta}>
                      {group.since ? `Nhận ngày ${vnDateString(group.since, VN_DAY_MONTH)} · ` : ''}còn {group.owedQty} cần trả
                    </Text>
                    {dueItem?.returnDueAt && (
                      <View style={styles.dueRow}>
                        <Clock size={12} color={anyOverdue ? colors.error : colors.textSecondary} />
                        <Text style={[styles.dueText, anyOverdue && { color: colors.error, fontWeight: '600' }]}>
                          {`Hạn hoàn trả: ${vnDateTimeString(dueItem.returnDueAt)}`}
                        </Text>
                      </View>
                    )}
                  </View>
                  <ChevronRight size={iconSize.md} color={colors.primaryStrong} strokeWidth={iconStroke} />
                </TouchableOpacity>
                {group.rows.map((row) => {
                  const avail = maxDeclarable(row);
                  const pendingQty = pendingByCustodyItem.get(row.partRequestItemId) ?? 0;
                  return (
                    <View key={row.partRequestItemId} style={styles.line}>
                      <View style={styles.flex1}>
                        <Text style={styles.lineName} numberOfLines={2}>{row.partNameSnapshot || 'Linh kiện'}</Text>
                        <Text style={styles.lineSubMeta}>
                          {`Xuất ${row.issuedQty} · Dùng ${row.usedQty} · Phải trả ${row.returnDueQty ?? (row.issuedQty - row.usedQty)}`}
                          {pendingQty > 0 ? ` · Chờ duyệt ${pendingQty}` : ''}
                          {row.usageRecorded === false && openReturnGroup(row) === 'declare' ? ' · Chưa ghi dùng' : ''}
                        </Text>
                      </View>
                      <View style={styles.lineRight}>
                        <Text style={styles.lineQty}>{`×${row.outstandingQty}`}</Text>
                        {avail > 0 && (
                          <TouchableOpacity
                            style={styles.declareBtn}
                            onPress={() => openDeclareModal(row)}
                            accessibilityRole="button"
                            accessibilityLabel={`Khai báo trả ${row.partNameSnapshot}`}
                          >
                            <Text style={styles.declareBtnText}>Khai trả</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    </View>
                  );
                })}
              </View>
            );
          })}

          {submittedRequests.length > 0 && (
            <View style={styles.faultyBox}>
              <Text style={styles.faultyTitle} accessibilityRole="header">
                {`Lịch sử khai báo hoàn trả · ${submittedRequests.length}`}
              </Text>
              {submittedRequests.map((req) => {
                const st = REQUEST_STATUS_TEXT[req.status];
                const tone = colors.tone[st.tone];
                return (
                  <View key={req.id} style={styles.historyRow}>
                    <View style={styles.codeRow}>
                      <Text style={styles.lineName}>{req.partNameSnapshot}</Text>
                      <View style={[styles.badge, { backgroundColor: tone.bg }]}>
                        <PillText style={[styles.badgeText, { color: tone.text }]}>{st.label}</PillText>
                      </View>
                    </View>
                    <Text style={styles.lineSubMeta}>
                      {`${req.partRequestCode} · Khai báo ${req.declaredQty}`}
                      {req.status !== 'PENDING' ? ` · SM nhận ${req.acceptedQty} · Từ chối ${req.rejectedQty}` : ''}
                    </Text>
                    {req.rejectionReason && (
                      <Text style={[styles.rejectionText, { color: colors.error }]}>
                        {`Lý do từ chối: ${req.rejectionReason}`}
                      </Text>
                    )}
                    <Text style={styles.historyTime}>
                      {req.reviewedAt
                        ? `Xác nhận bởi ${req.reviewedByName || 'Quản lý'} · ${vnDateTimeString(req.reviewedAt)}`
                        : `Gửi lúc ${vnDateTimeString(req.createdAt)}`}
                    </Text>
                  </View>
                );
              })}
            </View>
          )}
        </ScrollView>
      )}

      {/* Lightweight Return Declaration Modal */}
      <Modal visible={!!declareTarget} transparent animationType="fade" onRequestClose={() => { if (!submittingDeclare) setDeclareTarget(null); }}>
        <KeyboardAvoidingView behavior={KEYBOARD_AVOIDING_BEHAVIOR} style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHead}>
              <Text style={styles.modalTitle}>Khai báo hoàn trả linh kiện</Text>
              <TouchableOpacity onPress={() => !submittingDeclare && setDeclareTarget(null)} accessibilityLabel="Đóng">
                <X size={20} color={colors.textSecondary} />
              </TouchableOpacity>
            </View>

            {declareTarget && (
              <>
                <Text style={styles.modalPartName}>{declareTarget.partNameSnapshot}</Text>
                <Text style={styles.lineSubMeta}>
                  {`Có thể khai tối đa: ${maxDeclarable(declareTarget)} (Xuất ${declareTarget.issuedQty} · Dùng ${declareTarget.usedQty})`}
                </Text>

                <Text style={styles.inputLabel}>Số lượng muốn trả</Text>
                <TextInput
                  value={declareQtyText}
                  onChangeText={setDeclareQtyText}
                  keyboardType="number-pad"
                  style={styles.textInput}
                  placeholder="Nhập số lượng"
                  placeholderTextColor={colors.muted}
                />

                <Text style={styles.inputLabel}>Tình trạng linh kiện</Text>
                <View style={styles.condRow}>
                  {CONDITION_OPTIONS.map((opt) => {
                    const selected = declareCondition === opt.key;
                    return (
                      <TouchableOpacity
                        key={opt.key}
                        style={[styles.condChip, selected && styles.condChipActive]}
                        onPress={() => setDeclareCondition(opt.key)}
                      >
                        <Text style={selected ? styles.condTextActive : styles.condText}>{opt.label}</Text>
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <Text style={styles.inputLabel}>Ghi chú (tùy chọn)</Text>
                <TextInput
                  value={declareNote}
                  onChangeText={setDeclareNote}
                  style={styles.textInput}
                  placeholder="Ví dụ: mang về kho cuối ngày..."
                  placeholderTextColor={colors.muted}
                />

                <View style={styles.modalActions}>
                  <TouchableOpacity
                    style={[styles.modalBtn, styles.modalCancelBtn]}
                    disabled={submittingDeclare}
                    onPress={() => setDeclareTarget(null)}
                  >
                    <Text style={styles.modalCancelText}>Hủy</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    style={[styles.modalBtn, styles.modalSubmitBtn, submittingDeclare && { opacity: 0.6 }]}
                    disabled={submittingDeclare}
                    onPress={handleSubmitDeclare}
                  >
                    {submittingDeclare ? (
                      <ActivityIndicator size="small" color={colors.surface} />
                    ) : (
                      <Text style={styles.modalSubmitText}>Gửi khai báo</Text>
                    )}
                  </TouchableOpacity>
                </View>
              </>
            )}
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  safeArea: { flex: 1, backgroundColor: colors.surface },
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 4, backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.divider },
  headerSpacer: { width: 44, height: 44 },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  filterBar: { backgroundColor: colors.surface, borderBottomWidth: 1, borderBottomColor: colors.divider },
  summary: { paddingHorizontal: 16, paddingTop: 12, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  chipRow: { paddingHorizontal: 16, paddingVertical: 12, gap: 8, alignItems: 'center' },
  chip: { minHeight: 44, paddingHorizontal: 14, justifyContent: 'center', borderRadius: 22, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.primarySoft, borderColor: colors.primary },
  chipText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.textSecondary },
  chipTextActive: { fontSize: 13, lineHeight: 18, fontWeight: '700', color: colors.primaryStrong },
  skeletonWrap: { flex: 1, padding: 16, backgroundColor: colors.background },
  content: { padding: 16, gap: 12 },
  contentCenter: { flexGrow: 1, justifyContent: 'center' },
  flex1: { flex: 1, gap: 2 },
  restrictionBox: { flexDirection: 'row', gap: 10, borderRadius: 12, borderWidth: 1, padding: 14, alignItems: 'flex-start' },
  restrictionTitle: { fontSize: 14, fontWeight: '700' },
  restrictionDesc: { fontSize: 13, lineHeight: 18, marginTop: 2 },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 16 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  codeRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  code: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  badge: { minHeight: 24, justifyContent: 'center', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 8 },
  badgeText: { fontSize: 12, lineHeight: 16, fontWeight: '600' },
  meta: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  dueRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  dueText: { fontSize: 12, color: colors.textSecondary },
  line: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12, paddingTop: 10, marginTop: 10, borderTopWidth: 1, borderTopColor: colors.divider },
  lineName: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  lineSubMeta: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
  lineRight: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  lineQty: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  declareBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primaryStrong },
  declareBtnText: { fontSize: 12, fontWeight: '700', color: colors.surface },
  faultyBox: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 4 },
  faultyTitle: { fontSize: 15, lineHeight: 22, fontWeight: '700', color: colors.text },
  faultyRow: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, paddingTop: 8, marginTop: 8, borderTopWidth: 1, borderTopColor: colors.divider },
  historyRow: { paddingTop: 10, marginTop: 10, borderTopWidth: 1, borderTopColor: colors.divider, gap: 4 },
  rejectionText: { fontSize: 12, fontWeight: '600' },
  historyTime: { fontSize: 11, color: colors.muted },
  emptyBox: { alignItems: 'center', justifyContent: 'center', padding: 32, gap: 8 },
  emptyTitle: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text, marginTop: 8, textAlign: 'center' },
  emptyDesc: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, textAlign: 'center' },
  textBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 16 },
  textBtnLabel: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  modalBackdrop: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.45)', justifyContent: 'center', padding: 20 },
  modalCard: { backgroundColor: colors.surface, borderRadius: 16, padding: 18, gap: 10 },
  modalHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  modalTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  modalPartName: { fontSize: 15, fontWeight: '700', color: colors.text },
  inputLabel: { fontSize: 12, fontWeight: '600', color: colors.textSecondary, marginTop: 4 },
  textInput: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 10, fontSize: 14, color: colors.text, backgroundColor: colors.background },
  condRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  condChip: { paddingHorizontal: 10, paddingVertical: 8, borderRadius: 8, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  condChipActive: { borderColor: colors.primaryStrong, backgroundColor: colors.primarySoft },
  condText: { fontSize: 12, color: colors.textSecondary },
  condTextActive: { fontSize: 12, fontWeight: '700', color: colors.primaryStrong },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 10 },
  modalBtn: { flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  modalCancelBtn: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  modalCancelText: { fontSize: 14, fontWeight: '600', color: colors.textSecondary },
  modalSubmitBtn: { backgroundColor: colors.primaryStrong },
  modalSubmitText: { fontSize: 14, fontWeight: '700', color: colors.surface },
});
