import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { supportCasesApi, type MySupportCase } from '../../../api/support-cases.api';
import { useAppTheme, type ThemeColors } from '../../../constants/theme';
import { useAuthStore } from '../../../store/auth.store';
import { caseStatusLabel, caseTypeLabel, pickCardCase, supportCaseWaitingText } from './support-case-copy';
import { useSupportCasesLive } from './useSupportCaseLive';

export const SCOPED_SUPPORT_PAGE_SIZE = 5;

export type SupportScope = { bookingId: string } | { serviceOrderId: string };

type ListState =
  | { status: 'loading' }
  | { status: 'error'; denied: boolean }
  | { status: 'ready'; rows: MySupportCase[]; total: number; page: number; totalPages: number; more: 'idle' | 'loading' | 'error' };

const scopeKey = (scope: SupportScope) => ('bookingId' in scope ? `b:${scope.bookingId}` : `o:${scope.serviceOrderId}`);
const statusOf = (error: unknown) => (error as { response?: { status?: number } })?.response?.status;

/**
 * V4 C1 (21/12/2026): the reader's own support cases for one booking that has no order yet (customer), or for an old
 * order the technician stepped off (participant only, the backend narrows `mine` to cases they took part in). Read and
 * open only: a tap goes to SupportCaseStandalone by case id, so back returns here. Nothing here cancels, rebooks,
 * changes the technician or opens a chat on its own; the case screen shows what the server allows.
 */
export default function ScopedSupportCasesCard({ scope, eyebrow, emptyText, readOnlyNote, testID = 'scoped-support' }: {
  scope: SupportScope;
  eyebrow: string;
  emptyText: string;
  /** Shown under the title for a participant who can only read (old technician). */
  readOnlyNote?: string;
  testID?: string;
}) {
  const navigation = useNavigation<any>();
  const { colors } = useAppTheme();
  const styles = makeStyles(colors);
  const userId = useAuthStore(s => s.user?.id ?? null);
  const key = `${userId ?? ''}|${scopeKey(scope)}`;
  const bookingId = 'bookingId' in scope ? scope.bookingId : undefined;
  const serviceOrderId = 'serviceOrderId' in scope ? scope.serviceOrderId : undefined;
  const [state, setState] = useState<ListState>({ status: 'loading' });
  const [expanded, setExpanded] = useState(false);
  // Only the latest read for the current account and scope may land; anything older is dropped.
  const token = useRef(0);
  const keyRef = useRef(key);

  const load = useCallback(async (page = 1) => {
    const mine = ++token.current;
    const forKey = key;
    if (page === 1) setState(prev => (prev.status === 'ready' ? prev : { status: 'loading' }));
    else setState(prev => (prev.status === 'ready' ? { ...prev, more: 'loading' } : prev));
    try {
      const result = await supportCasesApi.listMine({ bookingId, serviceOrderId, page, limit: SCOPED_SUPPORT_PAGE_SIZE }, { fresh: true });
      if (mine !== token.current || keyRef.current !== forKey) return;
      setState(prev => {
        // Merge pages by id: a case moving between pages while reading never shows twice.
        const base = page === 1 || prev.status !== 'ready' ? [] : prev.rows;
        const seen = new Set(base.map(row => row.id));
        const rows = [...base, ...result.data.filter(row => !seen.has(row.id))];
        return { status: 'ready', rows, total: result.total, page: result.page, totalPages: result.totalPages, more: 'idle' };
      });
    } catch (error) {
      if (mine !== token.current || keyRef.current !== forKey) return;
      const denied = [403, 404].includes(statusOf(error) ?? 0);
      // A failed "load more" keeps what is shown; a failed first read (or a lost right) clears it.
      setState(prev => (page > 1 && prev.status === 'ready' && !denied ? { ...prev, more: 'error' } : { status: 'error', denied }));
    }
  }, [key, bookingId, serviceOrderId]);

  // Another account or another booking/order: drop what was shown in this very render, then read again.
  const [shownKey, setShownKey] = useState(key);
  if (shownKey !== key) {
    setShownKey(key);
    setExpanded(false);
    setState({ status: 'loading' });
  }
  useEffect(() => {
    keyRef.current = key;
    token.current += 1;
  }, [key]);

  // First read, every return to this screen, and a new key (the callback changes with it).
  useFocusEffect(useCallback(() => { void load(1); }, [load]));
  const anyCase = useCallback(() => true, []);
  const reload = useCallback(() => { void load(1); }, [load]);
  useSupportCasesLive(anyCase, reload, state.status === 'ready', `scoped-support:${key}`);

  const open = (caseId: string) => navigation.navigate('SupportCaseStandalone', { caseId });
  const item = state.status === 'ready' ? pickCardCase(state.rows) : null;
  const others = state.status === 'ready' && item ? state.rows.filter(row => row.id !== item.id) : [];

  return <View testID={testID} style={styles.card}>
    <Text accessibilityRole="header" style={styles.eyebrow}>{eyebrow}</Text>
    {state.status === 'loading' ? <Text style={styles.muted}>Đang tải yêu cầu hỗ trợ…</Text> : null}
    {state.status === 'error' && state.denied ? <Text testID={`${testID}-denied`} style={styles.muted}>Không mở được hồ sơ này.</Text> : null}
    {state.status === 'error' && !state.denied ? <View style={styles.row}>
      <Text testID={`${testID}-error`} style={[styles.muted, styles.grow]}>Chưa tải được dữ liệu.</Text>
      <Pressable testID={`${testID}-retry`} accessibilityRole="button" onPress={() => void load(1)} style={[styles.button, styles.secondary]}>
        <Text style={styles.secondaryText}>Thử lại</Text>
      </Pressable>
    </View> : null}
    {state.status === 'ready' && !item ? <Text testID={`${testID}-empty`} style={styles.muted}>{emptyText}</Text> : null}
    {item ? <Pressable testID={`${testID}-case`} accessibilityRole="button" onPress={() => open(item.id)} style={styles.caseRow}
      accessibilityLabel={`${caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ'}, ${caseStatusLabel[item.status] || 'Chưa xác định'}. Xem yêu cầu`}>
      <Text testID={`${testID}-title`} style={styles.title}>
        {caseTypeLabel[item.caseType] || 'Yêu cầu hỗ trợ'} · {caseStatusLabel[item.status] || 'Chưa xác định'}
      </Text>
      <Text testID={`${testID}-waiting`} style={styles.muted}>{supportCaseWaitingText(item)}</Text>
      {readOnlyNote ? <Text testID={`${testID}-readonly`} style={styles.note}>{readOnlyNote}</Text> : null}
      <Text style={styles.link}>Xem yêu cầu</Text>
    </Pressable> : null}
    {state.status === 'ready' && state.total > 1 && !expanded ? <Pressable testID={`${testID}-all`} accessibilityRole="button"
      onPress={() => setExpanded(true)} style={styles.linkButton}>
      <Text style={styles.link}>Xem tất cả yêu cầu ({state.total})</Text>
    </Pressable> : null}
    {expanded ? others.map(row => <Pressable key={row.id} testID={`${testID}-row-${row.id}`} accessibilityRole="button"
      onPress={() => open(row.id)} style={styles.caseRow}>
      <Text style={styles.rowTitle}>{caseTypeLabel[row.caseType] || 'Yêu cầu hỗ trợ'} · {caseStatusLabel[row.status] || 'Chưa xác định'}</Text>
      <Text style={styles.muted}>{supportCaseWaitingText(row)}</Text>
    </Pressable>) : null}
    {expanded && state.status === 'ready' && state.page < state.totalPages ? <Pressable testID={`${testID}-more`} accessibilityRole="button"
      disabled={state.more === 'loading'} onPress={() => void load(state.page + 1)} style={styles.linkButton}>
      <Text style={styles.link}>{state.more === 'loading' ? 'Đang tải…' : state.more === 'error' ? 'Chưa tải được dữ liệu · Thử lại' : 'Tải thêm'}</Text>
    </Pressable> : null}
  </View>;
}

// Theme spacing tokens (constants/theme `spacing`): xs 4, sm 8, md 16.
const SP = { xs: 4, sm: 8, md: 16 } as const;

const makeStyles = (colors: ThemeColors) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: SP.md, gap: SP.sm, marginTop: SP.sm },
  eyebrow: { color: colors.textSecondary, fontSize: 12, lineHeight: 16, fontWeight: '700', letterSpacing: 0.6 },
  title: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  rowTitle: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '600' },
  muted: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  note: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontStyle: 'italic' },
  row: { flexDirection: 'row', alignItems: 'center', gap: SP.sm },
  grow: { flex: 1 },
  caseRow: { gap: 2, minHeight: 44, paddingVertical: SP.xs },
  linkButton: { minHeight: 44, justifyContent: 'center' },
  link: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  button: { minHeight: 44, borderRadius: 12, paddingHorizontal: SP.md, justifyContent: 'center', alignItems: 'center' },
  secondary: { borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  secondaryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
});
