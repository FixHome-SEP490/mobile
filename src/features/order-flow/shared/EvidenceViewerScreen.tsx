import React, { useState } from 'react';
import {
  ActivityIndicator,
  Image,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Calendar, ChevronLeft, ChevronRight, ImageOff } from 'lucide-react-native';
import PillText from '../../../components/PillText';
import { iconStroke, lightTheme as colors } from '../../../constants/theme';
import { vnDateTimeString } from '../../../utils/vn-time';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { resolveEvidenceViewerItem, visibleEvidence } from './order-detail-view-models';
import { ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';

const TYPE_LABEL: Record<string, string> = {
  BEFORE: 'Trước sửa chữa',
  AFTER: 'Sau sửa chữa',
  ADDITIONAL: 'Ảnh bổ sung',
  CHECKIN_FACE: 'Ảnh khuôn mặt',
  PART_OLD: 'Linh kiện cũ',
  PART_NEW: 'Linh kiện mới',
  PART_INSTALLED: 'Linh kiện đã lắp',
  PART_RECEIPT: 'Hóa đơn linh kiện',
};

export default function EvidenceViewerScreen() {
  const { key, snapshot } = useOrderSession();
  const navigation = useNavigation<any>();
  const route = useRoute<any>();
  const { height: windowHeight } = useWindowDimensions();

  const initialId = String(route.params?.evidenceId ?? '');
  const [selectedId, setSelectedId] = useState<{ initial: string; current: string } | null>(null);
  const activeId = selectedId && selectedId.initial === initialId ? selectedId.current : initialId;

  const role = key?.role ?? 'customer';
  const list = snapshot?.access === 'current' && snapshot.resources.evidence.status === 'ready'
    ? visibleEvidence(role, snapshot.resources.evidence.data)
    : [];
  const evidence = snapshot?.access === 'current' && snapshot.resources.evidence.status === 'ready'
    ? resolveEvidenceViewerItem(role, snapshot.resources.evidence.data, activeId)
    : null;

  const mediaUrl = evidence?.mediaUrl ?? '';
  const [imageState, setImageState] = useState<{ url: string; loading: boolean; error: boolean } | null>(null);
  const loadingImage = imageState && imageState.url === mediaUrl ? imageState.loading : true;
  const imageError = imageState && imageState.url === mediaUrl ? imageState.error : false;

  const currentIndex = evidence ? list.findIndex((item) => item.id === evidence.id) : -1;
  const hasPrev = currentIndex > 0;
  const hasNext = currentIndex >= 0 && currentIndex < list.length - 1;
  const stageHeight = Math.min(Math.max(Math.round(windowHeight * 0.52), 300), 480);

  return (
    <TaskScreenShell
      hideVisitPanel
      title="Xem ảnh"
      onBack={() => backFromFlow(navigation)}
      contentStyle={styles.scrollContent}
    >
      {!evidence ? (
        <ReadOnlyNotice>
          Ảnh này không khả dụng trong phiên hiện tại. Có thể quyền đã thay đổi hoặc ảnh không thuộc danh sách được phép xem.
        </ReadOnlyNotice>
      ) : (
        <View style={styles.root}>
          {/* Bounded image stage: never uses height:'100%' inside a ScrollView */}
          <View style={[styles.stage, { height: stageHeight }]}>
            {imageError ? (
              <View style={styles.fallbackBox}>
                <ImageOff size={28} strokeWidth={iconStroke} color="#CBD5E1" />
                <Text style={styles.fallbackText}>Không tải được ảnh. Vui lòng kiểm tra kết nối và thử lại.</Text>
              </View>
            ) : (
              <Image
                key={mediaUrl}
                source={{ uri: evidence.mediaUrl }}
                resizeMode="contain"
                accessibilityIgnoresInvertColors
                accessibilityLabel={TYPE_LABEL[evidence.type] ?? 'Ảnh bằng chứng'}
                onLoadStart={() => setImageState({ url: mediaUrl, loading: true, error: false })}
                onLoadEnd={() => setImageState({ url: mediaUrl, loading: false, error: false })}
                onError={() => setImageState({ url: mediaUrl, loading: false, error: true })}
                style={styles.image}
              />
            )}
            {loadingImage && !imageError ? (
              <View style={styles.loaderOverlay} pointerEvents="none">
                <ActivityIndicator size="small" color="#FFFFFF" />
              </View>
            ) : null}
          </View>

          {/* Metadata Card */}
          <View style={styles.metaCard}>
            <View style={styles.metaHeader}>
              <View style={styles.typePill}>
                <PillText style={styles.typePillText}>
                  {TYPE_LABEL[evidence.type] ?? 'Ảnh bổ sung'}
                </PillText>
              </View>
              {list.length > 1 && currentIndex >= 0 ? (
                <Text style={styles.counterText}>
                  Ảnh {currentIndex + 1}/{list.length}
                </Text>
              ) : null}
            </View>

            <View style={styles.timeRow}>
              <Calendar size={14} strokeWidth={iconStroke} color={colors.textSecondary} />
              <Text style={styles.timeText}>
                {vnDateTimeString(evidence.capturedAt ?? evidence.createdAt)}
              </Text>
            </View>

            {evidence.note ? (
              <Text style={styles.noteText}>{evidence.note}</Text>
            ) : null}
          </View>

          {/* Prev / Next Navigation when multiple photos exist */}
          {list.length > 1 && currentIndex >= 0 ? (
            <View style={styles.navRow}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ảnh trước"
                accessibilityState={{ disabled: !hasPrev }}
                disabled={!hasPrev}
                onPress={() => hasPrev && setSelectedId({ initial: initialId, current: list[currentIndex - 1].id })}
                style={({ pressed }) => [
                  styles.navButton,
                  !hasPrev && styles.navButtonDisabled,
                  pressed && hasPrev && { opacity: 0.8 },
                ]}
              >
                <ChevronLeft size={18} strokeWidth={iconStroke} color={colors.text} />
                <Text style={styles.navButtonText}>Ảnh trước</Text>
              </Pressable>

              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Ảnh tiếp theo"
                accessibilityState={{ disabled: !hasNext }}
                disabled={!hasNext}
                onPress={() => hasNext && setSelectedId({ initial: initialId, current: list[currentIndex + 1].id })}
                style={({ pressed }) => [
                  styles.navButton,
                  !hasNext && styles.navButtonDisabled,
                  pressed && hasNext && { opacity: 0.8 },
                ]}
              >
                <Text style={styles.navButtonText}>Ảnh tiếp theo</Text>
                <ChevronRight size={18} strokeWidth={iconStroke} color={colors.text} />
              </Pressable>
            </View>
          ) : null}
        </View>
      )}
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  scrollContent: {
    flexGrow: 1,
    paddingBottom: 24,
  },
  root: {
    gap: 12,
  },
  stage: {
    width: '100%',
    backgroundColor: '#0F172A',
    borderRadius: 16,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
  loaderOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(15, 23, 42, 0.25)',
  },
  fallbackBox: {
    paddingHorizontal: 24,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  fallbackText: {
    color: '#E2E8F0',
    fontSize: 13,
    lineHeight: 19,
    textAlign: 'center',
  },
  metaCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
    gap: 8,
  },
  metaHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  typePill: {
    borderRadius: 999,
    backgroundColor: colors.primarySoft,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  typePillText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '700',
    color: colors.primaryStrong,
  },
  counterText: {
    fontSize: 12,
    lineHeight: 16,
    fontWeight: '600',
    color: colors.textSecondary,
  },
  timeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  timeText: {
    fontSize: 13,
    lineHeight: 18,
    color: colors.textSecondary,
  },
  noteText: {
    fontSize: 14,
    lineHeight: 20,
    color: colors.text,
  },
  navRow: {
    flexDirection: 'row',
    gap: 10,
  },
  navButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  navButtonDisabled: {
    opacity: 0.4,
  },
  navButtonText: {
    fontSize: 14,
    fontWeight: '600',
    color: colors.text,
  },
});
