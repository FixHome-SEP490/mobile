import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ChevronRight, Plus, Trash2, Wrench, type LucideIcon } from 'lucide-react-native';
import { costItemRowSubtotal, type CostItemFieldErrors, type CostItemRow } from '../shared/CostItemEditor';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';

/** One section = title (and hint) outside, one bordered card inside, rows separated by hairlines. */
export function Section({ title, hint, required, children }: { title: string; hint?: string; required?: boolean; children: React.ReactNode }) {
  const items = React.Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.section}>
      <View style={styles.sectionHead}>
        <Text accessibilityRole="header" accessibilityLabel={required ? `${title}, bắt buộc` : undefined} style={styles.sectionTitle}>{title}{required ? <Text style={{ color: colors.error }}> *</Text> : null}</Text>
        {hint ? <Text style={styles.sectionHint}>{hint}</Text> : null}
      </View>
      <View style={styles.card}>
        {items.map((item, i) => (
          <React.Fragment key={i}>
            {i > 0 && <View style={styles.divider} />}
            {item}
          </React.Fragment>
        ))}
      </View>
    </View>
  );
}

/** The one "add" control, last row of a section card. */
export function AddRow({ label, testID, hint, disabled, onPress }: { label: string; testID: string; hint?: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityHint={hint} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.addRow, pressed && styles.pressedRow, disabled && styles.disabled]}>
      <View style={styles.addIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
        <Plus size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
      </View>
      <Text style={styles.addText}>{label}</Text>
    </Pressable>
  );
}

/** Navigation row, same look as the order hub rows. */
export function LinkRow({ label, testID, Icon, onPress, disabled }: { label: string; testID: string; Icon: LucideIcon; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.linkRow, pressed && styles.pressedRow, disabled && styles.disabled]}>
      <View style={styles.linkTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants"><Icon size={20} strokeWidth={1.75} color={colors.primaryStrong} /></View>
      <Text style={styles.linkLabel}>{label}</Text>
      <ChevronRight size={20} strokeWidth={1.75} color={colors.muted} />
    </Pressable>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {children}
      {error ? <Text accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
    </View>
  );
}

function IconButton({ label, testID, disabled, onPress, children }: { label: string; testID: string; disabled?: boolean; onPress: () => void; children: React.ReactNode }) {
  return (
    <Pressable testID={testID} accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled: !!disabled }} disabled={disabled} onPress={onPress} hitSlop={4}
      style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed, disabled && styles.disabled]}>
      {children}
    </Pressable>
  );
}

export function LaborCard({ row, index, errors, disabled, onChange, onRemove }: {
  row: CostItemRow; index: number; errors?: CostItemFieldErrors; disabled: boolean; onChange: (next: CostItemRow) => void; onRemove: () => void;
}) {
  const subtotal = costItemRowSubtotal(row);
  const id = (suffix: string) => `quote-labor-${row.key}-${suffix}`;
  return (
    <View testID={`quote-labor-${row.key}`} style={styles.item}>
      <View style={styles.cardHead}>
        <View style={styles.addIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Wrench size={15} strokeWidth={iconStroke} color={colors.primaryStrong} />
        </View>
        <Text style={styles.cardTitle}>Công việc {index + 1}</Text>
        <IconButton testID={id('remove')} label={`Xóa công việc ${index + 1}`} disabled={disabled} onPress={onRemove}>
          <Trash2 size={18} strokeWidth={iconStroke} color={colors.error} />
        </IconButton>
      </View>
      <Field label="Nội dung" error={errors?.description}>
        <TextInput testID={id('description')} accessibilityLabel="Nội dung công việc" editable={!disabled} value={row.description} maxLength={2000}
          onChangeText={description => onChange({ ...row, description })} placeholder="Ví dụ: Vệ sinh dàn lạnh" placeholderTextColor={colors.muted}
          style={[styles.input, !!errors?.description && styles.inputError]} />
      </Field>
      <View style={styles.twoCols}>
        <View style={styles.col}>
          <Field label="Đơn giá (đ)" error={errors?.unitPrice}>
            <TextInput testID={id('unitprice')} accessibilityLabel="Đơn giá" editable={!disabled} value={row.unitPrice} keyboardType="number-pad" maxLength={9}
              onChangeText={unitPrice => onChange({ ...row, unitPrice: unitPrice.replace(/\D/g, '') })} placeholder="150000" placeholderTextColor={colors.muted}
              style={[styles.input, !!errors?.unitPrice && styles.inputError]} />
          </Field>
        </View>
        <View style={styles.col}>
          <Field label="Bảo hành (ngày)" error={errors?.laborWarrantyDays}>
            <TextInput testID={id('warranty')} accessibilityLabel="Số ngày bảo hành tiền công" editable={!disabled} value={row.laborWarrantyDays} keyboardType="number-pad" maxLength={4}
              onChangeText={laborWarrantyDays => onChange({ ...row, laborWarrantyDays: laborWarrantyDays.replace(/\D/g, '') })} placeholder="Mặc định" placeholderTextColor={colors.muted}
              style={[styles.input, !!errors?.laborWarrantyDays && styles.inputError]} />
          </Field>
        </View>
      </View>
      {subtotal !== null ? (
        <View style={styles.subtotalBar}>
          <Text style={styles.subtotalLabel}>Thành tiền</Text>
          <Text style={styles.subtotalValue}>{formatVnd(subtotal)}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  sectionHead: { gap: 2 },
  sectionTitle: { color: colors.text, fontSize: 16, lineHeight: 24, fontWeight: '700' },
  sectionHint: { color: colors.textSecondary, fontSize: 13, lineHeight: 19 },
  card: { backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, overflow: 'hidden' },
  item: { padding: spacing.md, gap: 10 },
  divider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  addRow: { minHeight: 52, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: spacing.md },
  addIconTile: { width: 28, height: 28, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  addText: { color: colors.primaryStrong, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  pressedRow: { backgroundColor: colors.divider },
  linkRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.md, paddingVertical: 8 },
  linkTile: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  linkLabel: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '500' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  cardTitle: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  field: { gap: 4 },
  fieldLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, color: colors.text, fontSize: 16, backgroundColor: colors.background },
  inputError: { borderColor: colors.error, backgroundColor: colors.tone.danger.bg },
  twoCols: { flexDirection: 'row', gap: 10 },
  col: { flex: 1, minWidth: 0 },
  error: { color: colors.error, fontSize: 13, lineHeight: 19 },
  subtotalBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.primarySoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  subtotalLabel: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  subtotalValue: { color: colors.primaryStrong, fontSize: 15, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  meta: { color: colors.textSecondary, fontSize: 13, lineHeight: 19, fontVariant: ['tabular-nums'] },
  iconBtn: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
