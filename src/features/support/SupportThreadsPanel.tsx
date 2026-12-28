import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { Ionicons } from '@expo/vector-icons';
import type { RootStackParamList } from '../../types';
import { supportCasesApi, type MySupportThread } from '../../api/support-cases.api';
import { chatSocketService } from '../../services/chat-socket.service';
import { isOwnSupportRead } from '../../hooks/useSupportUnreadCount';
import { lightTheme as colors, spacing } from '../../constants/theme';
import { vnDateString } from '../../utils/vn-time';
import PillText from '../../components/PillText';
import { supportStatusLabel, supportThreadTitle, threadsLoadError } from './support-general';

type Nav = NativeStackNavigationProp<RootStackParamList>;
const PAGE_SIZE = 20;

function activityText(iso: string | null): string {
  if (!iso) return '';
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const minutes = Math.floor((Date.now() - then) / 60000);
  if (minutes < 1) return 'Vừa xong';
  if (minutes < 60) return `${minutes} phút`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} giờ`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days} ngày`;
  return vnDateString(iso);
}

/**
 * N01 "Hỗ trợ FixHome": the reader's own support cases (order cases, general cases, historical appeals) from
 * `GET /support/cases/mine/threads`, newest activity first. The unread count is the server's; this list never marks
 * anything read. A row opens that case by its id (SupportCaseStandalone), where the chat marks read only what is on screen.
 */
export default function SupportThreadsPanel() {
  const navigation = useNavigation<Nav>();
  const [rows, setRows] = useState<MySupportThread[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const asked = useRef(0);

  /** Page 1 replaces the list; a later page is appended (rows already shown are not repeated). */
  const load = useCallback(async (target: number, mode: 'initial' | 'refresh' | 'more' = 'initial') => {
    const mine = ++asked.current;
    if (mode === 'refresh') setRefreshing(true);
    if (mode === 'more') setLoadingMore(true);
    try {
      const result = await supportCasesApi.listMyThreads({ page: target, limit: PAGE_SIZE });
      if (mine !== asked.current) return;
      setRows((current) => {
        if (target === 1) return result.data;
        const seen = new Set(current.map((r) => r.caseId));
        return [...current, ...result.data.filter((r) => !seen.has(r.caseId))];
      });
      setPage(result.page);
      setTotalPages(result.totalPages);
      setError(null);
    } catch (e) {
      if (mine === asked.current) setError(threadsLoadError(e));
    } finally {
      if (mine === asked.current) { setLoading(false); setRefreshing(false); setLoadingMore(false); }
    }
  }, []);

  // Coming back from a case reads the list again, so the unread counts follow the server.
  useFocusEffect(useCallback(() => { void load(1); }, [load]));

  // A new message or a case update for this reader: read page 1 again (no local guess of the counts).
  useEffect(() => {
    void chatSocketService.connect();
    return chatSocketService.subscribe({
      onSupportChatMessage: () => { void load(1); },
      // Read here or on another device: the row's count follows the tab's.
      onSupportChatRead: (payload) => { if (isOwnSupportRead(payload)) void load(1); },
      onReconnected: () => { void load(1); },
    });
  }, [load]);

  const openCreate = () => navigation.navigate('SupportGeneralCreate');
  const openCase = (caseId: string) => navigation.navigate('SupportCaseStandalone', { caseId });

  const renderItem = ({ item }: { item: MySupportThread }) => {
    const title = supportThreadTitle(item);
    const status = supportStatusLabel(item.caseStatus, item.scope);
    const time = activityText(item.lastMessage?.createdAt || item.activityAt);
    const preview = item.lastMessage ? `${item.lastMessage.mine ? 'Bạn: ' : 'FixHome: '}${item.lastMessage.preview}` : 'Chưa có tin nhắn';
    const unread = item.unreadCount;
    return (
      <TouchableOpacity
        testID={`support-thread-${item.caseId}`}
        style={styles.row}
        activeOpacity={0.7}
        accessibilityRole="button"
        accessibilityLabel={[title, status, time, unread > 0 ? `${unread} tin chưa đọc` : null].filter(Boolean).join(', ')}
        onPress={() => openCase(item.caseId)}
      >
        <View style={styles.rowTop}>
          <Text style={[styles.title, unread > 0 && styles.strong]} numberOfLines={1}>{title}</Text>
          <Text style={styles.time}>{time}</Text>
        </View>
        <View style={styles.rowBottom}>
          <Text style={[styles.preview, unread > 0 && styles.previewUnread]} numberOfLines={1}>{preview}</Text>
          {unread > 0 && (
            <View style={styles.badge}><PillText style={styles.badgeText}>{unread > 99 ? '99+' : unread}</PillText></View>
          )}
        </View>
        <Text style={styles.meta}>#{item.caseId.slice(0, 8).toUpperCase()} · {status}</Text>
      </TouchableOpacity>
    );
  };

  const header = (
    <View style={styles.headerWrap}>
      <TouchableOpacity testID="support-threads-create" style={styles.cta} onPress={openCreate} accessibilityRole="button"
        accessibilityLabel="Liên hệ hỗ trợ FixHome" activeOpacity={0.82}>
        <Ionicons name="add" size={20} color={colors.surface} />
        <Text style={styles.ctaText}>Liên hệ hỗ trợ</Text>
      </TouchableOpacity>
      {!!error && rows.length > 0 && (
        <View style={styles.errorBanner} accessibilityRole="alert">
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity onPress={() => load(1, 'refresh')} accessibilityRole="button" style={styles.retry}>
            <Text style={styles.retryText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      )}
    </View>
  );

  if (loading) {
    return <View style={styles.center}><ActivityIndicator color={colors.primary} /><Text style={styles.emptyText}>Đang tải…</Text></View>;
  }

  return (
    <FlatList
      testID="support-threads-list"
      data={rows}
      keyExtractor={(item) => item.caseId}
      renderItem={renderItem}
      ListHeaderComponent={header}
      contentContainerStyle={rows.length === 0 ? styles.emptyWrap : styles.listContent}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(1, 'refresh')} tintColor={colors.primary} />}
      ListEmptyComponent={
        <View style={styles.center}>
          <Ionicons name="help-buoy-outline" size={56} color={colors.muted} />
          {error ? <>
            <Text style={styles.emptyTitle} accessibilityRole="alert">{error}</Text>
            <TouchableOpacity testID="support-threads-retry" style={styles.retry} onPress={() => load(1, 'refresh')} accessibilityRole="button">
              <Text style={styles.retryText}>Thử lại</Text>
            </TouchableOpacity>
          </> : <>
            <Text style={styles.emptyTitle}>Bạn chưa có yêu cầu hỗ trợ nào.</Text>
            <Text style={styles.emptyText}>Khi cần FixHome giúp về tài khoản, hồ sơ, ứng dụng, tiền nạp/rút hay đặt dịch vụ, hãy gửi yêu cầu tại đây.</Text>
          </>}
        </View>
      }
      ListFooterComponent={page < totalPages ? (
        <TouchableOpacity testID="support-threads-more" style={styles.more} disabled={loadingMore}
          onPress={() => load(page + 1, 'more')} accessibilityRole="button" accessibilityState={{ disabled: loadingMore, busy: loadingMore }}>
          {loadingMore ? <ActivityIndicator color={colors.primary} /> : <Text style={styles.retryText}>Xem thêm</Text>}
        </TouchableOpacity>
      ) : undefined}
    />
  );
}

const styles = StyleSheet.create({
  headerWrap: { paddingHorizontal: spacing.md, paddingTop: spacing.sm, paddingBottom: spacing.sm, gap: spacing.sm },
  cta: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  ctaText: { color: colors.surface, fontSize: 16, fontWeight: '700' },
  listContent: { paddingBottom: spacing.xl },
  emptyWrap: { flexGrow: 1 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg, gap: spacing.sm },
  emptyTitle: { color: colors.text, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  emptyText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, textAlign: 'center' },
  row: { paddingHorizontal: spacing.md, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, gap: 4 },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flex: 1, color: colors.text, fontSize: 15, fontWeight: '600' },
  strong: { fontWeight: '700' },
  time: { color: colors.textSecondary, fontSize: 12 },
  rowBottom: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  preview: { flex: 1, color: colors.textSecondary, fontSize: 14 },
  previewUnread: { color: colors.text, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 12 },
  badge: { minWidth: 22, height: 22, borderRadius: 11, paddingHorizontal: 6, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: colors.surface, fontSize: 12, fontWeight: '700' },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, padding: spacing.sm, borderRadius: 12, backgroundColor: colors.tone.danger.bg },
  errorText: { flex: 1, color: colors.tone.danger.text, fontSize: 13 },
  retry: { minHeight: 44, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center' },
  retryText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  more: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
