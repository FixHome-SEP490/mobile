import React, { useCallback, useEffect, useState } from 'react';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import {
  FlatList,
  Image,
  RefreshControl,
  StatusBar,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  TextInput
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import * as Haptics from 'expo-haptics';
import { useFocusEffect, useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { messagingApi, type ConversationItem } from '../../api/messaging.api';
import { useAppTheme } from '../../constants/theme';
import { chatSocketService } from '../../services/chat-socket.service';
import { useAuthStore } from '../../store/auth.store';
import { vnDateString } from '../../utils/vn-time';
import { matchesSearch } from '../../utils/search-text';
import BackButton from '../../components/BackButton';
import PillText from '../../components/PillText';
import SupportThreadsPanel from '../../features/support/SupportThreadsPanel';
import { useSupportUnreadCount } from '../../hooks/useSupportUnreadCount';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/**
 * Why a row is read-only, in the same words as the open chat. Only the server's `closedReason`
 * tells why; without one the reason is not guessed (it used to say "another technician" for a
 * job the technician had finished himself).
 */
export function chatReadOnlyTag(item: Pick<ConversationItem, 'canSend' | 'closedReason'>): string | null {
  if (item.canSend) return null;
  if (item.closedReason === 'order_completed') return 'Chỉ xem lại — đơn đã hoàn tất';
  if (item.closedReason === 'order_cancelled') return 'Chỉ xem lại — đơn đã huỷ';
  return 'Chỉ xem lại';
}

/** Letter of the given name: skips a note in brackets and tokens that do not start with a letter ("Trần Quốc Việt (kiểm thử 103)" gives "V"). */
export function initialsOf(name: string): string {
  const parts = name.replace(/\([^)]*\)/g, ' ').trim().split(/\s+/).filter((part) => /^\p{L}/u.test(part));
  if (parts.length === 0) return '?';
  return parts[parts.length - 1][0].toUpperCase();
}

function relativeTime(iso: string | null): string {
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
export default function ChatListScreen() {
  const { colors, isDark } = useAppTheme();
  const styles = getStyles(colors);
  const navigation = useNavigation<Nav>();
  const isCustomer = useAuthStore((state) => state.user?.role) === 'customer';
  const [conversations, setConversations] = useState<ConversationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  // N01: "Đơn hàng" (conversations with the other party of an order) or "Hỗ trợ FixHome" (the reader's support cases).
  const route = useRoute<RouteProp<RootStackParamList, 'ChatList'>>();
  const asked = route.params?.tab === 'support' ? 'support' as const : 'orders' as const;
  const [tab, setTab] = useState<'orders' | 'support'>(asked);
  // Opened again with another tab asked for (the profile's "Yêu cầu hỗ trợ của tôi"): follow it.
  const [lastAsked, setLastAsked] = useState(asked);
  if (lastAsked !== asked) { setLastAsked(asked); setTab(asked); }
  const supportUnread = useSupportUnreadCount();

  const load = useCallback(async (mode: 'initial' | 'refresh' = 'initial') => {
    if (mode === 'refresh') setRefreshing(true);
    try {
      const data = await messagingApi.listConversations();
      setConversations(data);
      setError(null);
    } catch {
      setError('Không tải được danh sách tin nhắn. Kéo xuống để thử lại.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      void load();
    }, [load]),
  );

  useEffect(() => {
    void chatSocketService.connect();
    const unsubscribe = chatSocketService.subscribe({
      onConversationUpdated: () => {
        void load();
      },
      // Messages that came while the connection was down: the list and unread counts are read again (27/12).
      onReconnected: () => {
        void load();
      },
    });
    return unsubscribe;
  }, [load]);

  // Accents and case do not matter: "nguyen" finds "Nguyễn", "hoa" finds both "Hoà" and "Hòa".
  const filteredConversations = conversations.filter((c) => matchesSearch(searchQuery, c.counterpart.fullName));

  const renderItem = ({ item }: { item: ConversationItem }) => (
    <TouchableOpacity
      style={styles.row}
      activeOpacity={0.7}
      accessibilityRole="button"
      accessibilityLabel={`Cuộc trò chuyện với ${item.counterpart.fullName}`}
      accessibilityHint="Mở cuộc trò chuyện để xem tin nhắn"
      onPress={() => {
        Haptics.selectionAsync();
        navigation.navigate('ChatThread', {
          conversationId: item.id,
          counterpartName: item.counterpart.fullName,
          serviceName: item.serviceName ?? undefined,
        });
      }}
    >
      {item.counterpart.avatarUrl ? (
        <Image source={{ uri: item.counterpart.avatarUrl }} style={styles.avatar} />
      ) : (
        <View style={[styles.avatar, styles.avatarFallback]}>
          <Text style={styles.avatarText}>{initialsOf(item.counterpart.fullName)}</Text>
        </View>
      )}

      <View style={styles.rowBody}>
        <View style={styles.rowTop}>
          <Text style={styles.name} numberOfLines={1}>
            {item.counterpart.fullName}
          </Text>
          <Text style={styles.time}>{relativeTime(item.lastMessageAt)}</Text>
        </View>

        {!!(item.serviceName || item.orderCode) && (
          <Text style={styles.serviceNote} numberOfLines={1}>
            {[item.serviceName, item.orderCode].filter(Boolean).join(" · ")}
          </Text>
        )}

        <View style={styles.rowBottom}>
          <Text
            style={[styles.preview, item.unreadCount > 0 && styles.previewUnread]}
            numberOfLines={1}
          >
            {item.lastMessagePreview ?? 'Chưa có tin nhắn nào'}
          </Text>
          {item.unreadCount > 0 && (
            <View style={styles.badge}>
              <PillText style={styles.badgeText}>
                {item.unreadCount > 99 ? '99+' : item.unreadCount}
              </PillText>
            </View>
          )}
        </View>

        {!item.canSend && (
          <PillText style={styles.readOnlyTag}>{chatReadOnlyTag(item)}</PillText>
        )}
      </View>
    </TouchableOpacity>
  );

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      {/* Header: conversations open only from a received or active job,
          so there is no compose action here. */}
      <View style={styles.header}>
        <BackButton />
        <Text style={styles.headerTitle} accessibilityRole="header">Tin nhắn</Text>
        <View style={styles.headerBtn} />
      </View>

      <View style={styles.tabs} accessibilityRole="tablist">
        {([['orders', 'Đơn hàng'], ['support', 'Hỗ trợ FixHome']] as const).map(([key, label]) => (
          <TouchableOpacity
            key={key}
            testID={`chat-tab-${key}`}
            style={[styles.tab, tab === key && styles.tabActive]}
            onPress={() => setTab(key)}
            accessibilityRole="tab"
            accessibilityLabel={key === 'support' && supportUnread > 0 ? `${label}, ${supportUnread} yêu cầu có tin chưa đọc` : label}
            accessibilityState={{ selected: tab === key }}
            activeOpacity={0.8}
          >
            <Text style={[styles.tabText, tab === key && styles.tabTextActive]} numberOfLines={1}>{label}</Text>
            {key === 'support' && supportUnread > 0 && (
              <View style={styles.badge}><PillText testID="support-unread" style={styles.badgeText}>{supportUnread > 99 ? '99+' : supportUnread}</PillText></View>
            )}
          </TouchableOpacity>
        ))}
      </View>

      {tab === 'support' ? <SupportThreadsPanel /> : <>
      {/* The support tab has its own button; here the customer reaches FixHome without switching tab. */}
      {isCustomer && (
        <TouchableOpacity
          testID="chat-contact-support"
          style={styles.supportBtn}
          onPress={() => navigation.navigate('SupportGeneralCreate')}
          accessibilityRole="button"
          accessibilityLabel="Liên hệ hỗ trợ FixHome"
          activeOpacity={0.8}
        >
          <Ionicons name="help-buoy-outline" size={20} color={colors.primaryStrong} />
          <Text style={styles.supportBtnText} numberOfLines={1}>Liên hệ hỗ trợ</Text>
        </TouchableOpacity>
      )}
      {/* Search Bar */}
      <View style={styles.searchContainer}>
        <View style={styles.searchBox}>
          <Ionicons name="search" size={20} color={colors.muted} />
          <TextInput
            style={styles.searchInput}
            placeholder="Tìm kiếm tin nhắn"
            placeholderTextColor={colors.muted}
            value={searchQuery}
            onChangeText={setSearchQuery}
            accessibilityLabel="Tìm kiếm tin nhắn"
            returnKeyType="search"
          />
        </View>
      </View>

      {!!error && !loading && conversations.length > 0 && (
        <View style={styles.errorBanner}>
          <Text style={styles.errorBannerText} numberOfLines={2}>
            {error}
          </Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => load('refresh')}
            accessibilityRole="button"
            accessibilityLabel="Thử tải lại danh sách tin nhắn"
            activeOpacity={0.7}
          >
            <Text style={styles.retryBtnText}>Thử lại</Text>
          </TouchableOpacity>
        </View>
      )}

      {loading ? (
        <View style={styles.center}>
          <Text style={styles.loadingText}>Đang tải…</Text>
          <CustomerSkeleton variant="notification" rows={5} />
        </View>
      ) : (
        <FlatList
          data={filteredConversations}
          keyExtractor={(item) => item.id}
          renderItem={renderItem}
          contentContainerStyle={
            filteredConversations.length === 0 ? styles.emptyWrap : styles.listContent
          }
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={() => load('refresh')} tintColor={colors.primary} />
          }
          ListEmptyComponent={
            <View style={styles.center}>
              <Ionicons name="chatbubbles-outline" size={56} color={colors.muted} />
              <Text style={styles.emptyTitle}>Chưa có cuộc trò chuyện nào</Text>
              <Text style={styles.emptyText}>
                {error ??
                  'Cuộc trò chuyện sẽ mở ra sau khi bạn đặt lịch và thợ nhận được yêu cầu.'}
              </Text>
              {!!error && (
                <TouchableOpacity
                  style={[styles.retryBtn, styles.emptyRetryBtn]}
                  onPress={() => load('refresh')}
                  accessibilityRole="button"
                  accessibilityLabel="Thử tải lại danh sách tin nhắn"
                  activeOpacity={0.7}
                >
                  <Text style={styles.retryBtnText}>Thử lại</Text>
                </TouchableOpacity>
              )}
            </View>
          }
        />
      )}
      </>}
    </SafeAreaView>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.surface },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  headerBtn: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabs: { flexDirection: 'row', marginHorizontal: 16, marginTop: 12, padding: 4, borderRadius: 12, backgroundColor: colors.divider },
  tab: { flex: 1, minHeight: 40, borderRadius: 9, flexDirection: 'row', paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' },
  tabActive: { backgroundColor: colors.surface },
  tabText: { flexShrink: 1, fontSize: 15, fontWeight: '600', color: colors.textSecondary },
  tabTextActive: { color: colors.text },
  headerTitle: { flex: 1, textAlign: 'center', fontSize: 18, fontWeight: '700', color: colors.text },
  supportBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    minHeight: 48,
    marginHorizontal: 16,
    marginTop: 12,
    borderRadius: 12,
    backgroundColor: colors.primaryTint,
  },
  supportBtnText: { fontSize: 15, fontWeight: '600', color: colors.primaryStrong },
  searchContainer: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
  },
  searchBox: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.divider,
    borderRadius: 10,
    paddingHorizontal: 12,
    minHeight: 44,
  },
  searchInput: {
    flex: 1,
    marginLeft: 8,
    fontSize: 16,
    color: colors.text,
    paddingVertical: 12,
  },
  errorBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginHorizontal: 16,
    marginBottom: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: colors.tone.danger.bg,
  },
  errorBannerText: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    color: colors.tone.danger.text,
  },
  retryBtn: {
    minWidth: 88,
    minHeight: 44,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  retryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.primaryStrong,
  },
  emptyRetryBtn: { marginTop: 16 },
  loadingText: {
    marginTop: 12,
    fontSize: 14,
    color: colors.textSecondary,
  },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  listContent: { paddingVertical: 4, paddingBottom: 16 },
  emptyWrap: { flexGrow: 1 },
  emptyTitle: {
    marginTop: 16,
    fontSize: 16,
    fontWeight: '700',
    color: colors.text,
  },
  emptyText: {
    marginTop: 8,
    fontSize: 14,
    color: colors.textSecondary,
    textAlign: 'center',
    lineHeight: 20,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 76,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: colors.surface,
    borderBottomWidth: 1,
    borderBottomColor: colors.divider,
  },
  avatar: { width: 52, height: 52, borderRadius: 26, marginRight: 12 },
  avatarFallback: {
    backgroundColor: colors.primaryTint,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 20, fontWeight: '700', color: colors.primaryStrong },
  rowBody: {
    flex: 1,
    justifyContent: 'center',
    paddingBottom: 4,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  name: { flex: 1, fontSize: 16, fontWeight: '700', color: colors.text },
  time: { fontSize: 13, color: colors.muted, marginLeft: 8 },
  serviceNote: { fontSize: 13, color: colors.primaryStrong, marginTop: 2 },
  rowBottom: { flexDirection: 'row', alignItems: 'center', marginTop: 4 },
  preview: { flex: 1, fontSize: 14, color: colors.textSecondary },
  previewUnread: { color: colors.text, fontWeight: '600' },
  badge: {
    minWidth: 24,
    height: 24,
    borderRadius: 12,
    paddingHorizontal: 6,
    backgroundColor: colors.error,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
  },
  badgeText: { color: colors.surface, fontSize: 12, fontWeight: '700' },
  readOnlyTag: { marginTop: 4, fontSize: 12, color: colors.tone.warning.text },
});
