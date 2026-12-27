import React from 'react';
import { formatVnd } from '../../../utils/format';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Info, Package, Trash2 } from 'lucide-react-native';
import type { PartDeclarationInput, PartDeclarationSource, PartDeclarationView } from '../../../api/orders.api';
import { AddRow } from '../technician/QuotationItemCards';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';

export const PART_NAME_MAX = 200;
export const PART_BRAND_MAX = 200;
export const PART_QTY_MIN = 1;
export const PART_QTY_MAX = 100;
export const PART_PRICE_MAX = 999_999_999;
export const PART_NOTE_MAX = 1000;
export const PART_WARRANTY_DAYS_MAX = 3650;
export const PART_MAX_ITEMS = 20;
export const PART_RECEIPT_HINT_FROM_VND = 500_000;

export interface PartDeclarationRow {
  key: string;
  name: string;
  brandModel: string;
  quantity: string;
  source: PartDeclarationSource;
  referencePriceVnd: string;
  /** Days the technician promises for the part; "0" = no warranty. Blank until the technician answers. */
  warrantyDays: string;
  note: string;
}

export interface PartDeclarationFieldErrors {
  name?: string;
  brandModel?: string;
  quantity?: string;
  referencePriceVnd?: string;
  warrantyDays?: string;
  note?: string;
}

let partRowSeq = 0;

export function createPartDeclarationRow(seed: Partial<PartDeclarationRow> = {}): PartDeclarationRow {
  partRowSeq += 1;
  return {
    key: `part-${Date.now().toString(36)}-${partRowSeq}`,
    name: '',
    brandModel: '',
    quantity: '1',
    source: 'technician_bought',
    referencePriceVnd: '',
    warrantyDays: '',
    note: '',
    ...seed,
  };
}

export function partViewToRow(view: Pick<PartDeclarationView, 'name' | 'brandModel' | 'quantity' | 'source' | 'referencePriceVnd' | 'note'> & { warrantyDays?: number | null }): PartDeclarationRow {
  return createPartDeclarationRow({
    name: view.name ?? '',
    brandModel: view.brandModel ?? '',
    quantity: String(view.quantity ?? 1),
    source: view.source === 'customer_supplied' ? 'customer_supplied' : 'technician_bought',
    referencePriceVnd: String(view.referencePriceVnd ?? 0),
    warrantyDays: view.warrantyDays == null ? '' : String(view.warrantyDays),
    note: view.note ?? '',
  });
}

const DIGITS = /^\d+$/;

export function validatePartDeclarationRows(rows: PartDeclarationRow[]): Record<string, PartDeclarationFieldErrors> {
  const out: Record<string, PartDeclarationFieldErrors> = {};
  for (const row of rows) {
    const e: PartDeclarationFieldErrors = {};
    const name = row.name.trim();
    if (!name) e.name = 'Nhập tên linh kiện.';
    else if (name.length > PART_NAME_MAX) e.name = `Tên linh kiện tối đa ${PART_NAME_MAX} ký tự.`;

    if (row.brandModel.trim().length > PART_BRAND_MAX) {
      e.brandModel = `Hãng/model tối đa ${PART_BRAND_MAX} ký tự.`;
    }

    const qStr = row.quantity.trim();
    const q = DIGITS.test(qStr) ? Number(qStr) : NaN;
    if (!Number.isSafeInteger(q) || q < PART_QTY_MIN || q > PART_QTY_MAX) {
      e.quantity = `Số lượng từ ${PART_QTY_MIN} đến ${PART_QTY_MAX}.`;
    }

    const pStr = row.referencePriceVnd.trim();
    const p = DIGITS.test(pStr) ? Number(pStr) : NaN;
    if (row.source !== 'customer_supplied' && (!Number.isSafeInteger(p) || p < 0 || p > PART_PRICE_MAX)) {
      e.referencePriceVnd = 'Nhập thành tiền linh kiện (đ) từ 0 trở lên.';
    }

    const wStr = row.warrantyDays.trim();
    const w = DIGITS.test(wStr) ? Number(wStr) : NaN;
    if (row.source !== 'customer_supplied' && (!Number.isSafeInteger(w) || w < 0 || w > PART_WARRANTY_DAYS_MAX)) {
      e.warrantyDays = `Nhập số ngày bạn bảo hành linh kiện (0 nếu không bảo hành, tối đa ${PART_WARRANTY_DAYS_MAX}).`;
    }

    if (row.note.trim().length > PART_NOTE_MAX) {
      e.note = `Ghi chú tối đa ${PART_NOTE_MAX} ký tự.`;
    }

    if (Object.keys(e).length > 0) out[row.key] = e;
  }
  return out;
}

export function partRowsToInputs(rows: PartDeclarationRow[]): PartDeclarationInput[] {
  return rows.map((row) => ({
    name: row.name.trim(),
    ...(row.brandModel.trim() ? { brandModel: row.brandModel.trim() } : {}),
    quantity: Number(row.quantity.trim()),
    source: row.source,
    referencePriceVnd: row.source === 'customer_supplied' ? 0 : Number(row.referencePriceVnd.trim()),
    ...(row.source === 'customer_supplied' ? {} : { warrantyDays: Number(row.warrantyDays.trim()) }),
    ...(row.note.trim() ? { note: row.note.trim() } : {}),
  }));
}

/** What the declared parts add to the customer's total: customer-supplied parts are free, a blank price counts as 0. */
export const partRowsTotal = (rows: PartDeclarationRow[]): number =>
  rows.reduce((sum, row) => sum + (row.source === 'customer_supplied' ? 0 : Number(row.referencePriceVnd.trim()) || 0), 0);

/** What a technician needs to know before declaring parts: one place, so both forms say the same short thing. */
/**
 * One clear sentence: how much is withheld, with a worked example. The rate is the order's live `parts.warranty_ops_fee_bps`
 * (admin can change it); night 27/12: no rate is assumed when the order does not carry one, so a changed rate is never
 * shown as the old default, and the line is called "Phí linh kiện" like the wallet and earnings screens.
 */
export const partFeeNote = (feeBps?: number | null): string => {
  if (typeof feeBps !== 'number' || !Number.isFinite(feeBps) || feeBps < 0) {
    return 'Phí linh kiện: FixHome trừ một phần tiền linh kiện khỏi tiền bạn nhận, theo mức đang áp dụng.';
  }
  return `Phí linh kiện: trừ ${String(feeBps / 100).replace('.', ',')}% tiền linh kiện khỏi tiền bạn nhận (ví dụ linh kiện ${formatVnd(200000)} thì trừ ${formatVnd(Math.round(200000 * feeBps / 10000))}).`;
};

export const partPolicyHint = (feeBps?: number | null): string =>
  `• Linh kiện khai ở đây được tính vào hóa đơn, khách trả qua FixHome.\n• ${partFeeNote(feeBps)}\n• Bạn ghi số ngày bảo hành linh kiện (0 nếu không bảo hành). FixHome không bảo hành linh kiện, số ngày này là cam kết của bạn để đối chiếu khi có tranh chấp.\n• Linh kiện không khai thì FixHome không chịu trách nhiệm.`;

export const partSourceLabel = (source: PartDeclarationSource): string =>
  source === 'customer_supplied' ? 'Khách có sẵn' : 'Kỹ thuật viên mua';

/** What the technician promised for a part, for display. Null for a customer-supplied part (nothing to promise). FixHome warrants labour only. */
export const partWarrantyText = (part: { source: PartDeclarationSource; warrantyDays?: number | null }): string | null =>
  part.source === 'customer_supplied' ? null
    : part.warrantyDays == null ? 'Thợ chưa ghi thời hạn bảo hành'
      : part.warrantyDays > 0 ? `Thợ bảo hành ${part.warrantyDays} ngày` : 'Thợ không bảo hành';

/** Short value paired with the label "Bảo hành của thợ", avoiding repeating "Thợ bảo hành". */
export const partWarrantyValue = (part: { source: PartDeclarationSource; warrantyDays?: number | null }): string | null =>
  part.source === 'customer_supplied' ? null
    : part.warrantyDays == null ? 'Chưa ghi thời hạn'
      : part.warrantyDays > 0 ? `${part.warrantyDays} ngày` : 'Không bảo hành';

export interface PartDeclarationEditorProps {
  rows: PartDeclarationRow[];
  errors: Record<string, PartDeclarationFieldErrors>;
  disabled?: boolean;
  testIDPrefix?: string;
  onChange: (next: PartDeclarationRow[]) => void;
  onClearRowError?: (rowKey: string) => void;
}

export default function PartDeclarationEditor({
  rows,
  errors,
  disabled = false,
  testIDPrefix = 'part-decl',
  onChange,
  onClearRowError,
}: PartDeclarationEditorProps) {
  const update = (rowKey: string, nextRow: PartDeclarationRow) => {
    if (disabled) return;
    onChange(rows.map((r) => (r.key === rowKey ? nextRow : r)));
    onClearRowError?.(rowKey);
  };

  const remove = (rowKey: string) => {
    if (disabled) return;
    onChange(rows.filter((r) => r.key !== rowKey));
  };

  const add = () => {
    if (disabled || rows.length >= PART_MAX_ITEMS) return;
    onChange([...rows, createPartDeclarationRow()]);
  };

  return (
    <View>
      {rows.map((row, index) => {
        const rowErr = errors[row.key];
        const priceNum = DIGITS.test(row.referencePriceVnd.trim()) ? Number(row.referencePriceVnd.trim()) : 0;
        const showReceiptHint = row.source === 'technician_bought' && priceNum >= PART_RECEIPT_HINT_FROM_VND;
        const id = (suffix: string) => `${testIDPrefix}-${index}-${suffix}`;

        return (
          <View key={row.key} testID={`${testIDPrefix}-row-${row.key}`} style={[styles.item, index > 0 && styles.divider]}>
            <View style={styles.cardHead}>
              <View style={styles.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Package size={15} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <Text style={styles.cardTitle}>Linh kiện {index + 1}</Text>
              <Pressable
                testID={id('remove')}
                accessibilityRole="button"
                accessibilityLabel={`Xóa linh kiện ${index + 1}`}
                accessibilityState={{ disabled }}
                disabled={disabled}
                onPress={() => remove(row.key)}
                hitSlop={4}
                style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed, disabled && styles.disabled]}
              >
                <Trash2 size={18} strokeWidth={iconStroke} color={colors.error} />
              </Pressable>
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>
                Tên linh kiện <Text style={styles.required}>*</Text>
              </Text>
              <TextInput
                testID={id('name')}
                accessibilityLabel={`Tên linh kiện ${index + 1}`}
                editable={!disabled}
                value={row.name}
                maxLength={PART_NAME_MAX}
                onChangeText={(name) => update(row.key, { ...row, name })}
                placeholder="Ví dụ: Tụ khởi động máy nén 35µF"
                placeholderTextColor={colors.muted}
                style={[styles.input, !!rowErr?.name && styles.inputError]}
              />
              {rowErr?.name ? <Text accessibilityRole="alert" style={styles.error}>{rowErr.name}</Text> : null}
            </View>

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Hãng / model</Text>
              <TextInput
                testID={id('brand')}
                accessibilityLabel={`Hãng hoặc model linh kiện ${index + 1}`}
                editable={!disabled}
                value={row.brandModel}
                maxLength={PART_BRAND_MAX}
                onChangeText={(brandModel) => update(row.key, { ...row, brandModel })}
                placeholder="Ví dụ: Daikin / Panasonic"
                placeholderTextColor={colors.muted}
                style={[styles.input, !!rowErr?.brandModel && styles.inputError]}
              />
              {rowErr?.brandModel ? <Text accessibilityRole="alert" style={styles.error}>{rowErr.brandModel}</Text> : null}
            </View>

            <View style={styles.twoCols}>
              <View style={styles.col}>
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>
                    Số lượng <Text style={styles.required}>*</Text>
                  </Text>
                  <TextInput
                    testID={id('quantity')}
                    accessibilityLabel={`Số lượng linh kiện ${index + 1}`}
                    editable={!disabled}
                    value={row.quantity}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={3}
                    onChangeText={(quantity) => update(row.key, { ...row, quantity: quantity.replace(/\D/g, '') })}
                    placeholder="1"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, !!rowErr?.quantity && styles.inputError]}
                  />
                  {rowErr?.quantity ? <Text accessibilityRole="alert" style={styles.error}>{rowErr.quantity}</Text> : null}
                </View>
              </View>

              {row.source !== 'customer_supplied' && <View style={styles.col}>
                <View style={styles.field}>
                  <Text style={styles.fieldLabel}>
                    Thành tiền linh kiện (đ) <Text style={styles.required}>*</Text>
                  </Text>
                  <TextInput
                    testID={id('price')}
                    accessibilityLabel={`Thành tiền linh kiện ${index + 1}, tổng tiền cho số lượng bên cạnh`}
                    editable={!disabled}
                    value={row.referencePriceVnd}
                    keyboardType="number-pad"
                    inputMode="numeric"
                    maxLength={9}
                    onChangeText={(referencePriceVnd) =>
                      update(row.key, { ...row, referencePriceVnd: referencePriceVnd.replace(/\D/g, '') })
                    }
                    placeholder="0"
                    placeholderTextColor={colors.muted}
                    style={[styles.input, !!rowErr?.referencePriceVnd && styles.inputError]}
                  />
                  {/* Bugs 389/424/443: the server takes this number as the line total, not a unit price. */}
                  <Text testID={id('price-help')} style={styles.fieldHelp}>Tổng tiền cho số lượng bên cạnh</Text>
                  {rowErr?.referencePriceVnd ? (
                    <Text accessibilityRole="alert" style={styles.error}>{rowErr.referencePriceVnd}</Text>
                  ) : null}
                </View>
              </View>}
              {row.source === 'customer_supplied' && (
                <View style={styles.col} />
              )}
            </View>

            {row.source !== 'customer_supplied' ? (
              <View style={styles.field}>
                <Text style={styles.fieldLabel}>
                  Bạn bảo hành linh kiện (ngày) <Text style={styles.required}>*</Text>
                </Text>
                <TextInput
                  testID={id('warranty-days')}
                  accessibilityLabel={`Số ngày bảo hành linh kiện ${index + 1}`}
                  editable={!disabled}
                  value={row.warrantyDays}
                  keyboardType="number-pad"
                  inputMode="numeric"
                  maxLength={4}
                  onChangeText={(warrantyDays) => update(row.key, { ...row, warrantyDays: warrantyDays.replace(/\D/g, '') })}
                  placeholder="Ví dụ: 90 (nhập 0 nếu không bảo hành)"
                  placeholderTextColor={colors.muted}
                  style={[styles.input, !!rowErr?.warrantyDays && styles.inputError]}
                />
                {rowErr?.warrantyDays ? <Text accessibilityRole="alert" style={styles.error}>{rowErr.warrantyDays}</Text> : (
                  <Text style={styles.fieldHelp}>Bạn bảo hành riêng; FixHome ghi lại để theo dõi.</Text>
                )}
              </View>
            ) : null}

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Nguồn linh kiện</Text>
              <View style={styles.sourceRow}>
                {(
                  [
                    { value: 'technician_bought' as const, label: 'Kỹ thuật viên mua' },
                    { value: 'customer_supplied' as const, label: 'Khách có sẵn' },
                  ]
                ).map((option) => {
                  const selected = row.source === option.value;
                  return (
                    <Pressable
                      key={option.value}
                      testID={id(`source-${option.value}`)}
                      accessibilityRole="radio"
                      accessibilityLabel={`${option.label} cho linh kiện ${index + 1}`}
                      accessibilityState={{ checked: selected, disabled }}
                      disabled={disabled}
                      onPress={() => update(row.key, { ...row, source: option.value })}
                      style={({ pressed }) => [
                        styles.sourceChip,
                        selected && styles.sourceChipSelected,
                        pressed && !disabled && styles.pressed,
                        disabled && styles.disabled,
                      ]}
                    >
                      <Text style={[styles.sourceText, selected && styles.sourceTextSelected]}>{option.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            {showReceiptHint ? (
              <View testID={id('receipt-hint')} style={styles.hintBanner}>
                <Info
                  size={16}
                  strokeWidth={iconStroke}
                  color={colors.tone.info.fg}
                  accessibilityElementsHidden
                  importantForAccessibility="no-hide-descendants"
                />
                <Text style={styles.hintText}>Cần chụp hóa đơn mua khi lắp</Text>
              </View>
            ) : null}

            <View style={styles.field}>
              <Text style={styles.fieldLabel}>Ghi chú</Text>
              <TextInput
                testID={id('note')}
                accessibilityLabel={`Ghi chú linh kiện ${index + 1}`}
                editable={!disabled}
                value={row.note}
                maxLength={PART_NOTE_MAX}
                onChangeText={(note) => update(row.key, { ...row, note })}
                placeholder="Thông số hoặc lưu ý thêm (tùy chọn)"
                placeholderTextColor={colors.muted}
                style={[styles.input, !!rowErr?.note && styles.inputError]}
              />
              {rowErr?.note ? <Text accessibilityRole="alert" style={styles.error}>{rowErr.note}</Text> : null}
            </View>
          </View>
        );
      })}

      {rows.length > 0 ? <View style={styles.hairline} /> : null}
      <AddRow
        testID={`${testIDPrefix}-add`}
        label="Thêm linh kiện"
        disabled={disabled || rows.length >= PART_MAX_ITEMS}
        onPress={add}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  item: { padding: spacing.md, gap: 10 },
  divider: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  hairline: { height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconTile: { width: 28, height: 28, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  cardTitle: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 22, fontWeight: '600' },
  iconBtn: { width: 44, height: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  field: { gap: 4 },
  fieldLabel: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  required: { color: colors.error },
  fieldHelp: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  input: { minHeight: 46, borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, color: colors.text, fontSize: 16, backgroundColor: colors.background },
  inputError: { borderColor: colors.error, backgroundColor: colors.tone.danger.bg },
  twoCols: { flexDirection: 'row', gap: 10 },
  col: { flex: 1, minWidth: 0 },  sourceRow: { flexDirection: 'row', gap: 8 },
  sourceChip: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 10 },
  sourceChipSelected: { borderColor: colors.primaryStrong, backgroundColor: colors.primarySoft },
  sourceText: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '500', textAlign: 'center' },
  sourceTextSelected: { color: colors.primaryStrong, fontWeight: '600' },
  hintBanner: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.tone.info.bg, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 8 },
  hintText: { flex: 1, color: colors.tone.info.text, fontSize: 13, lineHeight: 18, fontWeight: '500' },
  error: { color: colors.error, fontSize: 13, lineHeight: 19 },
  pressed: { opacity: 0.75 },
  disabled: { opacity: 0.5 },
});
