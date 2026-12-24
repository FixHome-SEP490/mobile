import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ChevronRight, Package } from 'lucide-react-native';
import PillText from '../../../components/PillText';
import { PartMetaBox, partRecordStyles as rs } from '../technician/PartRecordsScreen';
import type { PartDeclarationView } from '../../../api/orders.api';
import { iconStroke, lightTheme as colors } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';

export function serialText(part: PartDeclarationView): string {
  return part.noSerial ? 'Không có serial' : (part.serial || 'Chưa có serial');
}

/** Same cards as the technician's part records (status, key facts, "open the record"), read-only: the page behind "Hồ sơ linh kiện". */
export function InstalledPartCards({ parts, onOpen }: { parts: PartDeclarationView[]; onOpen?: (part: PartDeclarationView) => void }) {
  const navigation = useNavigation<any>();
  return (
    <>
      {parts.map((part) => {
        const replaced = part.status === 'replaced';
        const tone = replaced ? colors.tone.neutral : colors.tone.success;
        return (
        <Pressable
          key={part.id}
          testID={`installed-part-${part.id}`}
          accessibilityRole="button"
          accessibilityLabel={`${part.name}, ${replaced ? 'đã thay' : 'đã lắp'}`}
          accessibilityHint="Xem hồ sơ chi tiết của linh kiện này"
          onPress={() => (onOpen ? onOpen(part) : navigation.navigate('InstalledPartDetail', { declarationId: part.id }))}
          style={({ pressed }) => [rs.card, rs.listCard, pressed && rs.pressed]}
        >
          <View style={rs.cardHead}>
            <View style={rs.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Package size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
            </View>
            <Text style={[rs.partTitle, rs.listName]} numberOfLines={2}>{part.name}</Text>
            <View style={[rs.badge, { backgroundColor: tone.bg }]}>
              <PillText style={[rs.badgeText, { color: tone.text }]}>{replaced ? 'Đã thay' : 'Đã lắp'}</PillText>
            </View>
          </View>
          <PartMetaBox decl={part} extra={[{ label: 'Serial', value: serialText(part) }]} />
          <View style={rs.listActionRow}>
            <Text style={rs.listActionText}>Xem hồ sơ linh kiện</Text>
            <ChevronRight size={16} strokeWidth={iconStroke} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          </View>
        </Pressable>
        );
      })}
    </>
  );
}

/** One compact single-line row per installed part; full facts and photos open on tap. Display only. */
export function InstalledPartsList({ parts }: { parts: PartDeclarationView[] }) {
  const navigation = useNavigation<any>();
  return (
    <View>
      {parts.map((part, idx) => {
        const supplied = String(part.source) === 'customer_supplied';
        const hasPrice = !supplied && part.billed !== false && Number.isFinite(part.referencePriceVnd);
        const title = part.quantity > 1 ? `${part.name} (×${part.quantity})` : part.name;
        return (
          <Pressable
            key={part.id}
            testID={`installed-part-${part.id}`}
            accessibilityRole="button"
            accessibilityLabel={`${part.name}, serial ${serialText(part)}`}
            accessibilityHint="Xem hồ sơ chi tiết của linh kiện này"
            onPress={() => navigation.navigate('InstalledPartDetail', { declarationId: part.id })}
            style={({ pressed }) => [styles.row, idx > 0 && styles.divider, pressed && styles.pressed]}
          >
            <View style={styles.tile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              <Package size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
            </View>
            <Text style={styles.name} numberOfLines={2}>{title}</Text>
            {supplied ? (
              <View style={styles.suppliedPill}>
                <PillText style={styles.suppliedText}>Khách có sẵn</PillText>
              </View>
            ) : hasPrice ? (
              <Text style={styles.price}>
                {part.quantity === 1 ? <Text style={styles.qtyPrefix}>{'1 × '}</Text> : null}
                {formatVnd(part.referencePriceVnd)}
              </Text>
            ) : null}
            <ChevronRight size={18} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 54, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  tile: { width: 34, height: 34, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  name: { flex: 1, minWidth: 0, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  price: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'], flexShrink: 0 },
  qtyPrefix: { color: colors.textSecondary, fontSize: 12, lineHeight: 18, fontWeight: '500', fontVariant: ['tabular-nums'] },
  suppliedPill: { backgroundColor: colors.divider, borderRadius: 6, paddingHorizontal: 8, paddingVertical: 2, flexShrink: 0 },
  suppliedText: { color: colors.textSecondary, fontSize: 11, lineHeight: 15, fontWeight: '600' },
});
