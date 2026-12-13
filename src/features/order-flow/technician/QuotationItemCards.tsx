import React from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { BookOpen, ChevronRight, Plus, Trash2, Wrench, type LucideIcon } from 'lucide-react-native';
import { costItemRowSubtotal, type CostItemFieldErrors, type CostItemRow } from '../shared/CostItemEditor';
import PillText from '../../../components/PillText';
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

/** The one "add" control, visually separated in the section footer. */
export function AddRow({ label, testID, hint, disabled, onPress }: { label: string; testID: string; hint?: string; disabled?: boolean; onPress: () => void }) {
  return (
    <View style={styles.addFooter}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityHint={hint}
        accessibilityState={{ disabled: !!disabled }}
        disabled={disabled}
        onPress={onPress}
        style={({ pressed }) => [styles.addBtn, pressed && styles.pressed, disabled && styles.disabled]}
      >
        <Plus size={16} strokeWidth={2} color={colors.primaryStrong} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />
        <Text style={styles.addBtnText}>{label}</Text>
      </Pressable>
    </View>
  );
}

export interface AddActionItem {
  label: string;
  subtitle?: string;
  accessibilityLabel?: string;
  hint?: string;
  testID: string;
  disabled?: boolean;
  tone?: 'primary' | 'neutral';
  icon?: 'catalog' | 'plus';
  onPress: () => void;
}

/** Side-by-side add choices in a distinct section footer so they never blend into item fields above. */
export function AddActionPair({ actions }: { actions: AddActionItem[] }) {
  return (
    <View style={[styles.addFooter, styles.addPairRow]}>
      {actions.map((action) => {
        const primary = action.tone === 'primary';
        const Icon = action.icon === 'catalog' ? BookOpen : Plus;
        return (
          <Pressable
            key={action.testID}
            testID={action.testID}
            accessibilityRole="button"
            accessibilityLabel={action.accessibilityLabel ?? action.label}
            accessibilityHint={action.hint}
            accessibilityState={{ disabled: !!action.disabled }}
            disabled={action.disabled}
            onPress={action.onPress}
            style={({ pressed }) => [
              styles.addChoice,
              primary ? styles.addChoicePrimary : styles.addChoiceNeutral,
              pressed && styles.pressed,
              action.disabled && styles.disabled,
            ]}
          >
            <View style={styles.addChoiceHead}>
              <Icon
                size={15}
                strokeWidth={2}
                color={primary ? colors.primaryStrong : colors.text}
                accessibilityElementsHidden
                importantForAccessibility="no-hide-descendants"
              />
              <Text style={[styles.addChoiceTitle, primary && styles.addChoiceTitlePrimary]} numberOfLines={1}>
                {action.label}
              </Text>
            </View>
            {action.subtitle ? (
              <Text style={[styles.addChoiceSub, primary && styles.addChoiceSubPrimary]} numberOfLines={1}>
                {action.subtitle}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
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

function Field({ label, hintRight, error, children }: { label: string; hintRight?: string | null; error?: string; children: React.ReactNode }) {
  return (
    <View style={styles.field}>
      <View style={styles.fieldLabelRow}>
        <Text style={styles.fieldLabel}>{label}</Text>
        {hintRight ? <Text style={styles.fieldHintRight}>{hintRight}</Text> : null}
      </View>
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
  const pricePreview = /^\d+$/.test(row.unitPrice.trim()) && Number(row.unitPrice.trim()) > 0
    ? formatVnd(Number(row.unitPrice.trim()))
    : null;
  if (row.serviceId) {
    // A catalog line: name, scope and price are FixHome's and cannot be edited; only the quantity can.
    return (
      <View testID={`quote-labor-${row.key}`} style={styles.item}>
        <View style={styles.cardHead}>
          <View style={styles.itemIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <Wrench size={16} strokeWidth={iconStroke} color={colors.primaryStrong} />
          </View>
          <View style={styles.cardTitleGroup}>
            <Text style={styles.cardTitle}>Công việc {index + 1}</Text>
            <View style={[styles.typeBadge, { backgroundColor: colors.tone.info.bg }]}>
              <PillText style={[styles.typeBadgeText, { color: colors.tone.info.text }]}>Theo danh mục</PillText>
            </View>
          </View>
          <IconButton testID={id('remove')} label={`Xóa công việc ${index + 1}`} disabled={disabled} onPress={onRemove}>
            <Trash2 size={18} strokeWidth={iconStroke} color={colors.error} />
          </IconButton>
        </View>
        <View style={styles.catalogBox}>
          <Text testID={id('catalog-name')} style={styles.catalogName}>{row.description}</Text>
          <Text style={styles.catalogMeta}>Giá niêm yết FixHome: {formatVnd(Number(row.unitPrice))} / lần</Text>
        </View>
        <Field label="Số lượng" error={errors?.quantity}>
          <TextInput testID={id('quantity')} accessibilityLabel="Số lượng" editable={!disabled} value={row.quantity} keyboardType="number-pad" inputMode="numeric" maxLength={3}
            onChangeText={quantity => onChange({ ...row, quantity: quantity.replace(/\D/g, '') })} placeholderTextColor={colors.muted}
            style={[styles.input, styles.numInput, !!errors?.quantity && styles.inputError]} />
        </Field>
        {subtotal !== null ? (
          <View style={styles.subtotalBar}>
            <Text style={styles.subtotalLabel}>Thành tiền</Text>
            <Text style={styles.subtotalValue}>{formatVnd(subtotal)}</Text>
          </View>
        ) : null}
      </View>
    );
  }
  return (
    <View testID={`quote-labor-${row.key}`} style={styles.item}>
      <View style={styles.cardHead}>
        <View style={styles.itemIconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Wrench size={16} strokeWidth={iconStroke} color={colors.primaryStrong} />
        </View>
        <View style={styles.cardTitleGroup}>
          <Text style={styles.cardTitle}>Công việc {index + 1}</Text>
          <View style={[styles.typeBadge, { backgroundColor: colors.tone.neutral.bg }]}>
            <PillText style={[styles.typeBadgeText, { color: colors.tone.neutral.text }]}>Ngoài danh mục</PillText>
          </View>
        </View>
        <IconButton testID={id('remove')} label={`Xóa công việc ${index + 1}`} disabled={disabled} onPress={onRemove}>
          <Trash2 size={18} strokeWidth={iconStroke} color={colors.error} />
        </IconButton>
      </View>
      <Field label="Nội dung công việc" error={errors?.description}>
        <TextInput testID={id('description')} accessibilityLabel="Nội dung công việc" editable={!disabled} value={row.description} maxLength={2000}
          onChangeText={description => onChange({ ...row, description })} placeholder="Ví dụ: Vệ sinh dàn lạnh" placeholderTextColor={colors.muted}
          style={[styles.input, !!errors?.description && styles.inputError]} />
      </Field>
      <View style={styles.twoCols}>
        <View style={styles.col}>
          <Field label="Đơn giá (₫)" hintRight={pricePreview} error={errors?.unitPrice}>
            <TextInput testID={id('unitprice')} accessibilityLabel="Đơn giá" editable={!disabled} value={row.unitPrice} keyboardType="number-pad" inputMode="numeric" maxLength={9}
              onChangeText={unitPrice => onChange({ ...row, unitPrice: unitPrice.replace(/\D/g, '') })} placeholder="150000" placeholderTextColor={colors.muted}
              style={[styles.input, styles.numInput, !!errors?.unitPrice && styles.inputError]} />
          </Field>
        </View>
        <View style={styles.col}>
          <Field label="Bảo hành (ngày)" error={errors?.laborWarrantyDays}>
            <TextInput testID={id('warranty')} accessibilityLabel="Số ngày bảo hành tiền công" editable={!disabled} value={row.laborWarrantyDays} keyboardType="number-pad" inputMode="numeric" maxLength={4}
              onChangeText={laborWarrantyDays => onChange({ ...row, laborWarrantyDays: laborWarrantyDays.replace(/\D/g, '') })} placeholder="Mặc định" placeholderTextColor={colors.muted}
              style={[styles.input, styles.numInput, !!errors?.laborWarrantyDays && styles.inputError]} />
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
  addFooter: { backgroundColor: colors.background, padding: 12 },
  addBtn: { minHeight: 46, borderRadius: 12, borderWidth: 1, borderColor: colors.primaryTint, backgroundColor: colors.primarySoft, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: spacing.md },
  addBtnText: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700' },
  addPairRow: { flexDirection: 'row', gap: 8 },
  addChoice: { flex: 1, minWidth: 0, minHeight: 54, borderRadius: 12, borderWidth: 1, justifyContent: 'center', paddingHorizontal: 10, paddingVertical: 8, gap: 2 },
  addChoicePrimary: { borderColor: colors.primaryTint, backgroundColor: colors.primarySoft },
  addChoiceNeutral: { borderColor: colors.border, backgroundColor: colors.surface },
  addChoiceHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5 },
  addChoiceTitle: { color: colors.text, fontSize: 13, lineHeight: 18, fontWeight: '700' },
  addChoiceTitlePrimary: { color: colors.primaryStrong },
  addChoiceSub: { color: colors.textSecondary, fontSize: 11, lineHeight: 15, textAlign: 'center' },
  addChoiceSubPrimary: { color: colors.primaryStrong, opacity: 0.85 },
  pressedRow: { backgroundColor: colors.divider },
  linkRow: { minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: spacing.md, paddingVertical: 8 },
  linkTile: { width: 36, height: 36, borderRadius: 8, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primarySoft },
  linkLabel: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '500' },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  itemIconTile: { width: 32, height: 32, borderRadius: 9, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center', flexShrink: 0 },
  cardTitleGroup: { flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  cardTitle: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '700' },
  typeBadge: { borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2, minHeight: 22, justifyContent: 'center' },
  typeBadgeText: { fontSize: 11, lineHeight: 15, fontWeight: '600' },
  catalogBox: { backgroundColor: colors.background, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, paddingHorizontal: 12, paddingVertical: 10, gap: 2 },
  catalogName: { color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  catalogMeta: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontVariant: ['tabular-nums'] },
  field: { gap: 4 },
  fieldLabelRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  fieldLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  fieldHintRight: { color: colors.primaryStrong, fontSize: 12, lineHeight: 16, fontWeight: '700', fontVariant: ['tabular-nums'] },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, color: colors.text, fontSize: 16, backgroundColor: colors.background },
  numInput: { fontVariant: ['tabular-nums'] },
  inputError: { borderColor: colors.error, backgroundColor: colors.tone.danger.bg },
  twoCols: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  col: { flex: 1, minWidth: 0 },
  error: { color: colors.error, fontSize: 13, lineHeight: 19 },
  subtotalBar: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', backgroundColor: colors.primarySoft, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9 },
  subtotalLabel: { color: colors.primaryStrong, fontSize: 13, lineHeight: 18, fontWeight: '600' },
  subtotalValue: { color: colors.primaryStrong, fontSize: 15, lineHeight: 20, fontWeight: '700', fontVariant: ['tabular-nums'] },
  iconBtn: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.7 },
  disabled: { opacity: 0.5 },
});
