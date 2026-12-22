import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { ChevronRight, Package } from 'lucide-react-native';
import PillText from '../../../components/PillText';
import { PartMetaBox, partRecordStyles as rs } from '../technician/PartRecordsScreen';
import type { PartDeclarationView } from '../../../api/orders.api';
import { iconStroke, lightTheme as colors } from '../../../constants/theme';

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

/** One compact row per installed part; the photos and the rest of the record open on tap. Display only. */
export function InstalledPartsList({ parts }: { parts: PartDeclarationView[] }) {
  const navigation = useNavigation<any>();
  return (
    <>
      {parts.map((part, idx) => (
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
          <View style={styles.main}>
            <Text style={styles.name} numberOfLines={2}>{part.name}</Text>
            <Text style={styles.meta} numberOfLines={2}>{[part.brandModel, `Serial: ${serialText(part)}`].filter(Boolean).join(' · ')}</Text>
          </View>
          <ChevronRight size={18} strokeWidth={iconStroke} color={colors.textSecondary} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        </Pressable>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { opacity: 0.7 },
  tile: { width: 34, height: 34, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  main: { flex: 1, minWidth: 0, gap: 1 },
  name: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
});
