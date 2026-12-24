import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Package } from 'lucide-react-native';
import type { PartDeclarationView } from '../../../api/orders.api';
import { iconSize, iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { InstalledPartCards } from './InstalledPartsList';
import { ReadOnlyNotice } from './TaskScreenShell';
import { partRecordStyles as rs } from '../technician/PartRecordsScreen';

export type PartRecordsState = 'loading' | 'error' | 'ready';

/**
 * The body of "Hồ sơ linh kiện", one layout for the order's own page and the one opened from a warranty claim:
 * what is installed, then the history of parts that were swapped out. Read-only.
 */
export function PartRecordsBody({ state, parts, replaced, onOpen }: {
  state: PartRecordsState;
  parts: PartDeclarationView[];
  replaced: PartDeclarationView[];
  onOpen?: (part: PartDeclarationView) => void;
}) {
  if (state === 'loading') {
    return (
      <View style={styles.stateCard}>
        <ActivityIndicator size="small" color={colors.primaryStrong} />
        <Text style={styles.stateText}>Đang tải hồ sơ linh kiện…</Text>
      </View>
    );
  }
  if (state === 'error') return <ReadOnlyNotice tone="error">Không thể tải hồ sơ linh kiện. Vui lòng thử lại.</ReadOnlyNotice>;
  if (parts.length === 0 && replaced.length === 0) {
    return (
      <View style={styles.emptyCard}>
        <View style={rs.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Package size={iconSize.md} strokeWidth={iconStroke} color={colors.primaryStrong} />
        </View>
        <View style={styles.copy}>
          <Text style={styles.emptyTitle}>Đơn này không có linh kiện đã lắp.</Text>
          <Text style={styles.hint}>Các linh kiện được xác nhận đã lắp ở đơn gốc sẽ hiển thị tại đây.</Text>
        </View>
      </View>
    );
  }
  return (
    <>
      <View style={styles.headerBanner}>
        <View style={rs.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Package size={iconSize.sm} strokeWidth={iconStroke} color={colors.primaryStrong} />
        </View>
        <View style={styles.copy}>
          <Text testID="installed-parts-count" style={rs.partTitle}>{parts.length > 0 ? `${parts.length} linh kiện đã lắp` : 'Linh kiện đã thay'}</Text>
          <Text style={styles.hint}>Chạm vào từng linh kiện để xem serial và ảnh tem.</Text>
        </View>
      </View>
      <InstalledPartCards parts={parts} onOpen={onOpen} />
      {replaced.length > 0 ? (
        <View testID="replaced-parts" style={{ gap: spacing.sm }}>
          <Text accessibilityRole="header" testID="replaced-parts-count" style={rs.partTitle}>{`Lịch sử thay (${replaced.length})`}</Text>
          <Text style={styles.hint}>Linh kiện đã được thay trong lượt bảo hành, hồ sơ cũ được giữ nguyên.</Text>
          <InstalledPartCards parts={replaced} onOpen={onOpen} />
        </View>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  stateCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.lg,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  stateText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '500' },
  emptyCard: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.md,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
  },
  copy: { flex: 1, minWidth: 0, gap: 2 },
  emptyTitle: { color: colors.text, fontSize: 15, lineHeight: 20, fontWeight: '700' },
  hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  headerBanner: {
    backgroundColor: colors.surface,
    borderRadius: 14,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: 12,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
});
