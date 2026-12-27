// SM-07: what a technician who stopped cooperating still has to finish, item by item. Counts and rows come from one
// server read, so they always agree. A failed read says so and is never shown as "nothing left"; "Đã thanh lý" is only
// ever the server's own confirmation.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { AlertTriangle } from 'lucide-react-native';
import ToneNote from '../../components/ToneNote';
import { useAppTheme } from '../../constants/theme';
import { technicianCooperationApi, type ObligationItem, type ObligationKind, type ObligationPage } from '../../api/technician-cooperation.api';
import type { RootStackParamList } from '../../types';
import { vnDateString, vnDateTimeString } from '../../utils/vn-time';
import { serviceOrderStatusView } from './technician-status';
import { claimStatusLabel, technicianClaimLabel } from './warranty/technician-warranty-groups';

const PAGE_SIZE = 10;
const KIND_LABEL: Record<ObligationKind, string> = { ORDER: 'Đơn đang làm', CLAIM: 'Yêu cầu bảo hành', WARRANTY: 'Bảo hành' };
const COVERAGE_LABEL: Record<string, string> = { active: 'Còn hạn', pending: 'Chưa bắt đầu', expired: 'Hết hạn', voided: 'Đã huỷ' };
const coverageLabel = (status: string) => COVERAGE_LABEL[status] ?? 'Chưa rõ trạng thái';

const codeOf = (item: ObligationItem) => (item.orderCode ? `#${item.orderCode}` : 'chưa rõ mã đơn');
function statusOf(item: ObligationItem): string {
  if (item.kind === 'ORDER') return serviceOrderStatusView(item.status).label;
  if (item.kind === 'WARRANTY') return coverageLabel(item.status);
  // With another technician, "Chờ bạn nhận" would be wrong.
  return item.readOnly ? claimStatusLabel(item.status) : technicianClaimLabel({ status: item.status as never, customerResponse: null }).label;
}
function dueOf(item: ObligationItem): string {
  if (item.kind === 'WARRANTY') return item.dueAt ? `Bảo hành đến ${vnDateString(item.dueAt)}` : 'Chưa rõ hạn bảo hành';
  if (item.dueAt) return `Lịch hẹn ${vnDateTimeString(item.dueAt)}`;
  return item.readOnly ? '' : 'Chưa có lịch hẹn';
}

export default function TechnicianObligations({ refreshKey }: { refreshKey: number }) {
  const { colors } = useAppTheme();
  const s = makeStyles(colors);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const [query, setQuery] = useState<{ kind: ObligationKind | null; page: number }>({ kind: null, page: 1 });
  const [result, setResult] = useState<ObligationPage | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const ask = useRef(0);

  const load = useCallback(async () => {
    const run = ++ask.current;
    setState('loading');
    try {
      const next = await technicianCooperationApi.obligations({ ...query, limit: PAGE_SIZE });
      if (run !== ask.current) return;
      // Work finished meanwhile: the last page may be gone.
      const last = Math.max(1, next.totalPages);
      if (query.page > last) { setQuery({ ...query, page: last }); return; }
      setResult(next); setState('ready');
    } catch {
      if (run !== ask.current) return;
      // Old rows and counts would read as the present: they go.
      setResult(null); setState('error');
    }
  }, [query]);
  useEffect(() => { void Promise.resolve().then(load); }, [load, refreshKey]);
  useEffect(() => () => { ask.current += 1; }, []);

  const counts = result?.counts;
  const total = counts ? counts.activeOrders + counts.activeWarranties + counts.openClaims : 0;
  const groups: { kind: ObligationKind | null; label: string; count: number }[] = counts ? [
    { kind: null, label: 'Tất cả', count: total },
    { kind: 'ORDER', label: 'Đơn đang làm', count: counts.activeOrders },
    { kind: 'CLAIM', label: 'Yêu cầu bảo hành', count: counts.openClaims },
    { kind: 'WARRANTY', label: 'Bảo hành còn hạn', count: counts.activeWarranties },
  ] : [];

  const action = (item: ObligationItem): { label: string; onPress: () => void } => {
    if (item.canOpen && item.kind === 'CLAIM' && item.claimId) {
      const claimId = item.claimId;
      return { label: 'Xem yêu cầu', onPress: () => navigation.navigate('TechnicianWarrantyDetail', { claimId }) };
    }
    if (item.canOpen && item.kind !== 'CLAIM') return { label: 'Xem đơn', onPress: () => navigation.navigate('TechnicianOrderDetail', { serviceOrderId: item.orderId }) };
    return { label: 'Liên hệ hỗ trợ', onPress: () => navigation.navigate('SupportGeneralCreate') };
  };

  return (
    <View testID="obligations" style={s.card}>
      <Text style={s.title} accessibilityRole="header">Nghĩa vụ còn lại</Text>
      {state === 'loading' && !result ? <ActivityIndicator color={colors.primaryStrong} accessibilityLabel="Đang tải nghĩa vụ còn lại" /> : null}
      {state === 'error' ? (
        <View testID="obligations-error" style={s.stack}>
          <ToneNote tone="danger" icon={AlertTriangle} alert>Chưa tải được nghĩa vụ. Vui lòng thử lại.</ToneNote>
          <TouchableOpacity testID="obligations-retry" accessibilityRole="button" style={s.button} onPress={() => void load()}>
            <Text style={s.buttonText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      ) : null}
      {result && state !== 'error' ? <>
        {result.clearedAt ? <Text testID="obligations-cleared" style={s.strong}>Đã thanh lý lúc {vnDateTimeString(result.clearedAt)}.</Text>
          : total === 0 ? <Text testID="obligations-waiting" style={s.text}>Không còn đơn, bảo hành hay yêu cầu bảo hành nào. FixHome sẽ xác nhận thanh lý tại đây.</Text> : null}
        {total > 0 ? <>
          <View style={s.chips}>
            {groups.map((g) => {
              const on = query.kind === g.kind;
              return (
                <Pressable key={g.label} testID={`obligations-group-${g.kind ?? 'ALL'}`} accessibilityRole="button" accessibilityState={{ selected: on }}
                  onPress={() => { if (!on) setQuery({ kind: g.kind, page: 1 }); }} style={[s.chip, on && s.chipOn]}>
                  <Text style={[s.chipText, on && s.chipTextOn]}>{`${g.label} (${g.count})`}</Text>
                </Pressable>
              );
            })}
          </View>
          {!result.items.length ? <Text style={s.muted}>Không có mục nào trong nhóm này.</Text> : null}
          {result.items.map((item) => {
            const open = action(item);
            const due = dueOf(item);
            return (
              <View key={`${item.kind}-${item.claimId ?? item.orderId}`} testID="obligation-item" style={s.item}>
                <Text style={s.strong}>{`${KIND_LABEL[item.kind]} ${codeOf(item)}`}</Text>
                <Text style={s.text}>{statusOf(item)}</Text>
                {due ? <Text style={s.muted}>{due}</Text> : null}
                {item.coverages.length > 1 ? item.coverages.map((c) => (
                  <Text key={c.id} style={s.muted}>{`• ${c.label}: ${coverageLabel(c.status)}${c.expiresAt ? `, đến ${vnDateString(c.expiresAt)}` : ''}`}</Text>
                )) : null}
                {item.blockedReason ? <Text testID="obligation-reason" style={s.muted}>{item.blockedReason}</Text> : null}
                <TouchableOpacity testID="obligation-open" accessibilityRole="button" accessibilityLabel={`${open.label} ${codeOf(item)}`} style={s.linkRow} onPress={open.onPress}>
                  <Text style={s.link}>{open.label} ›</Text>
                </TouchableOpacity>
              </View>
            );
          })}
          {result.totalPages > 1 ? (
            <View style={s.pager}>
              <TouchableOpacity testID="obligations-prev" accessibilityRole="button" disabled={state === 'loading' || result.page <= 1}
                accessibilityState={{ disabled: state === 'loading' || result.page <= 1 }} style={[s.button, (state === 'loading' || result.page <= 1) && s.disabled]}
                onPress={() => setQuery({ ...query, page: result.page - 1 })}><Text style={s.buttonText}>Trước</Text></TouchableOpacity>
              <Text testID="obligations-page" style={s.muted}>{`Trang ${result.page}/${result.totalPages}`}</Text>
              <TouchableOpacity testID="obligations-next" accessibilityRole="button" disabled={state === 'loading' || result.page >= result.totalPages}
                accessibilityState={{ disabled: state === 'loading' || result.page >= result.totalPages }} style={[s.button, (state === 'loading' || result.page >= result.totalPages) && s.disabled]}
                onPress={() => setQuery({ ...query, page: result.page + 1 })}><Text style={s.buttonText}>Sau</Text></TouchableOpacity>
            </View>
          ) : null}
        </> : null}
        {counts?.observedAt ? <Text style={s.muted}>Cập nhật lúc {vnDateTimeString(counts.observedAt)}</Text> : null}
      </> : null}
    </View>
  );
}

const makeStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: 16, gap: 8 },
  stack: { gap: 12 },
  title: { fontSize: 16, fontWeight: '700', color: colors.text },
  strong: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: colors.text, flexShrink: 1 },
  text: { fontSize: 15, lineHeight: 22, color: colors.text, flexShrink: 1 },
  muted: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, flexShrink: 1 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { minHeight: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, justifyContent: 'center', paddingHorizontal: 14 },
  chipOn: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.text },
  chipTextOn: { color: '#FFFFFF' },
  item: { borderTopWidth: 1, borderTopColor: colors.border, paddingTop: 10, gap: 2 },
  linkRow: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  link: { fontSize: 15, lineHeight: 22, fontWeight: '600', color: colors.primaryStrong },
  pager: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  button: { minHeight: 44, minWidth: 88, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  buttonText: { fontSize: 15, fontWeight: '600', color: colors.text },
  disabled: { opacity: 0.6 },
});
