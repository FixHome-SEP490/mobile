import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, usePreventRemove } from '@react-navigation/native';
import { assistedBookingDraftsApi, type AssistedDraft, type AssistedPreview, type AssistedRequest } from '../../api/assisted-booking-drafts.api';
import { isCatalogV2PreviewReady, isCatalogV2ServiceCode, type CatalogPricingPreview } from '../../api/catalog-pricing.api';
import { servicesApi, type ServiceItem } from '../../api/services.api';
import { usersApi, type AddressData } from '../../api/users.api';
import BookingSessionPicker from '../../components/BookingSessionPicker';
import ServiceDeviceDetails from '../../components/customer/ServiceDeviceDetails';
import { lightTheme as colors, spacing } from '../../constants/theme';
import { addressReadyForBooking } from '../../screens/customer/customer-booking-create';
import { draftTextProblem } from '../../screens/customer/customer-booking-draft';
import { bookingFreeTextError, VISIT_DESCRIPTION_MAX } from '../../screens/customer/customer-visit-draft';
import type { BookingSchedule } from '../../utils/booking-session';
import { bookingDescriptionRequired } from '../../utils/booking-window';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { formatAddressText } from '../../utils/vn-text';
import { ReadOnlyNotice, Section, TaskScreenShell } from '../order-flow/shared/TaskScreenShell';
import { applyEdit, draftToEdit, errorCode, errorStatus, sameEdit, type DraftEdit, type DraftEditItem } from './assisted-draft-edit';

const NOTE_MAX = 1000;
const QUANTITY_MAX = 1000;

/** The customer's own version of the draft, already priced by the server. Belongs to one draft version. */
export interface AppliedEdit {
  baseVersion: number;
  form: DraftEdit;
  request: AssistedRequest;
  preview: AssistedPreview;
  address: AssistedDraft['address'];
}

type Refs = { status: 'loading' } | { status: 'error' } | { status: 'ready'; addresses: AddressData[]; services: Map<string, ServiceItem> };

/**
 * PO 27/12/2026: the customer changes the saved address, session, quantity, price tier, device facts, description and note
 * of a draft FixHome prepared. Leaving with "Xem lại giá" asks the server for the price (`mine/:id/preview`, nothing is
 * written); confirming happens on the screen before. Content put back to what FixHome sent is no edit at all.
 */
export default function AssistedDraftEditor({ draft, request, initial, onCancel, onApplied, onStale }: {
  draft: AssistedDraft;
  request: AssistedRequest;
  initial: DraftEdit;
  onCancel: () => void;
  onApplied: (edit: AppliedEdit | null) => void;
  /** The draft cannot be edited any more: the screen before reads it again. */
  onStale: (message: string) => void;
}) {
  const navigation = useNavigation<any>();
  const [edit, setEdit] = useState(initial);
  const [refs, setRefs] = useState<Refs>({ status: 'loading' });
  const [previews, setPreviews] = useState<Record<number, CatalogPricingPreview | null>>({});
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const sending = useRef(false);
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  // Back goes to the review of this draft; going Home (or any other way out) leaves as usual.
  usePreventRemove(true, ({ data }) => {
    if (data.action.type === 'GO_BACK' || data.action.type === 'POP') onCancel();
    else navigation.dispatch(data.action);
  });

  const serviceIds = useMemo(() => [...new Set(request.kind === 'booking' ? [initial.items[0]?.serviceId] : initial.items.map((i) => i.serviceId))].filter(Boolean),
    [initial, request.kind]);
  const load = useCallback(async () => {
    try {
      const [addresses, services] = await Promise.all([usersApi.getAddresses(), Promise.all(serviceIds.map((id) => servicesApi.getServiceById(id)))]);
      if (alive.current) setRefs({ status: 'ready', addresses, services: new Map(services.map((s) => [s.id, s])) });
    } catch {
      if (alive.current) setRefs({ status: 'error' });
    }
  }, [serviceIds]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- reads the saved addresses and services once when the form opens
  useEffect(() => { void load(); }, [load]);

  const patch = (next: Partial<DraftEdit>) => { setFailure(null); setEdit((current) => ({ ...current, ...next })); };
  const patchItem = (index: number, next: Partial<DraftEditItem>) => setEdit((current) => ({
    ...current, items: current.items.map((item, i) => (i === index ? { ...item, ...next } : item)),
  }));
  const setSchedule = useCallback((schedule: BookingSchedule | null) => setEdit((current) => ({ ...current, schedule })), []);

  const several = edit.items.length > 1;
  const selected = refs.status === 'ready' ? refs.addresses.find((a) => a.id === edit.addressId) ?? null : null;

  /** Why this cannot be priced yet, with the same rules as the booking form; the server checks again. */
  const problem = (): string | null => {
    if (refs.status !== 'ready') return 'Đang tải địa chỉ và dịch vụ của bạn.';
    if (!addressReadyForBooking(selected)) return 'Chọn địa chỉ có vị trí hợp lệ.';
    if (!edit.schedule) return 'Chọn ngày và buổi hẹn.';
    for (const [index, item] of edit.items.entries()) {
      const at = several ? `Máy ${index + 1}: ` : '';
      const service = refs.services.get(item.serviceId) ?? null;
      if (!isCatalogV2PreviewReady({ service, preview: previews[index] ?? null, selectedVariantCode: item.variantCode, isAiFlow: false })) {
        return `${at}Chưa kiểm tra xong thông tin thiết bị. Đợi một chút hoặc bấm Thử lại ở phần đó.`;
      }
      if (!item.description.trim() && bookingDescriptionRequired(service, item.variantCode)) return `${at}Mô tả tình trạng của thiết bị.`;
      const textIssue = bookingFreeTextError(item.description, 'Mô tả');
      if (textIssue) return `${at}${textIssue}`;
    }
    return bookingFreeTextError(edit.note, 'Ghi chú cho thợ')
      || (draftTextProblem([...edit.items.map((i) => i.description), edit.note].join('\n')) ? 'Mô tả và ghi chú không được có đường dẫn (link).' : null);
  };

  const submit = async () => {
    if (sending.current) return;
    const issue = problem();
    if (issue) { setFailure(issue); return; }
    if (sameEdit(edit, draftToEdit(request, draft.currentQuote ?? draft.quote))) { onApplied(null); return; }
    const next = applyEdit(request, edit);
    sending.current = true;
    setBusy(true); setFailure(null);
    try {
      const preview = await assistedBookingDraftsApi.preview(draft.id, next);
      if (!alive.current) return;
      onApplied({ baseVersion: draft.version, form: edit, request: next, preview,
        address: selected ? { label: selected.label || null, text: formatAddressText([selected.line1, selected.ward, selected.district, selected.province]),
          areaPaused: preview.availability?.areaPaused === true } : null });
    } catch (error) {
      if (!alive.current) return;
      const status = errorStatus(error);
      const code = errorCode(error);
      if (status === 0 || status >= 500) setFailure('Chưa tính lại được giá. Kiểm tra mạng rồi thử lại.');
      else if (status === 429) setFailure('Bạn thao tác hơi nhanh. Đợi một chút rồi thử lại.');
      else if (code === 'OWNERSHIP_DENIED') { setFailure('Địa chỉ này không còn dùng được. Hãy chọn địa chỉ khác.'); void load(); }
      else if (status === 400 || status === 422) setFailure(extractApiErrorMessage(error, 'Nội dung chỉnh sửa chưa hợp lệ. Vui lòng kiểm tra lại.'));
      else onStale(code === 'SUPPORT_ACTION_UNAVAILABLE' ? 'Đơn nháp đã hết hạn hoặc không còn hiệu lực. Bạn có thể nhắn FixHome trong yêu cầu hỗ trợ.'
        : 'Chưa chỉnh sửa được đơn nháp này. Vui lòng xem lại nội dung mới nhất.');
    } finally {
      sending.current = false;
      if (alive.current) setBusy(false);
    }
  };

  return <TaskScreenShell title="Chỉnh sửa đơn nháp" onBack={onCancel} hideVisitPanel
    secondary={{ label: 'Bỏ chỉnh sửa', disabled: busy, onPress: onCancel, testID: 'assisted-edit-cancel' }}
    primary={{ label: 'Xem lại giá', loading: busy, disabled: busy || refs.status !== 'ready', onPress: () => void submit(), testID: 'assisted-edit-submit' }}>
    <ReadOnlyNotice>Chưa tạo đơn cho đến khi bạn xác nhận. Muốn đổi sang dịch vụ khác, hãy nhắn FixHome trong yêu cầu hỗ trợ.</ReadOnlyNotice>
    {refs.status === 'loading' ? <ReadOnlyNotice>Đang tải địa chỉ và dịch vụ của bạn…</ReadOnlyNotice> : null}
    {refs.status === 'error' ? <>
      <ReadOnlyNotice tone="error">Chưa tải được địa chỉ và dịch vụ của bạn.</ReadOnlyNotice>
      <Pressable testID="assisted-edit-reload" accessibilityRole="button" style={styles.link} onPress={() => { setRefs({ status: 'loading' }); void load(); }}>
        <Text style={styles.linkText}>Thử lại</Text>
      </Pressable>
    </> : null}
    {refs.status === 'ready' ? <>
      <Section title="Địa chỉ sửa chữa">
        <View accessibilityRole="radiogroup" style={styles.group}>
          {refs.addresses.map((address) => {
            const on = address.id === edit.addressId;
            const ready = addressReadyForBooking(address);
            return <Pressable key={address.id} testID={`assisted-edit-address-${address.id}`} accessibilityRole="radio" accessibilityState={{ checked: on, disabled: busy || !ready }}
              disabled={busy || !ready} onPress={() => patch({ addressId: address.id })} style={[styles.option, on && styles.optionOn, !ready && styles.dim]}>
              <Text style={styles.strong}>{address.label || 'Địa chỉ'}</Text>
              <Text style={styles.hint}>{formatAddressText([address.line1, address.ward, address.district, address.province])}</Text>
              {!ready ? <Text style={styles.warn}>Cần cập nhật vị trí GPS</Text> : null}
            </Pressable>;
          })}
          {refs.addresses.length === 0 ? <Text style={styles.hint}>Chưa có địa chỉ đã lưu. Thêm địa chỉ ở mục Tài khoản rồi quay lại.</Text> : null}
        </View>
      </Section>

      <View style={styles.block}>
        <Text accessibilityRole="header" style={styles.heading}>Thời gian hẹn</Text>
        <BookingSessionPicker value={edit.schedule} onChange={setSchedule} allowUrgent={false} />
      </View>

      {edit.items.map((item, index) => {
        const service = refs.services.get(item.serviceId);
        return <View key={`${index}|${item.serviceId}`} style={styles.block}>
          <Section title={several ? `Máy ${index + 1}: ${item.serviceName}` : item.serviceName}>
            <View style={styles.group}>
              {request.kind === 'booking' ? <View style={styles.quantityRow}>
                <Text style={[styles.strong, { flex: 1 }]}>Số lượng</Text>
                <Pressable testID="assisted-edit-quantity-minus" accessibilityRole="button" accessibilityLabel="Giảm số lượng" disabled={busy || edit.quantity <= 1}
                  accessibilityState={{ disabled: busy || edit.quantity <= 1 }} onPress={() => patch({ quantity: Math.max(1, edit.quantity - 1) })}
                  style={[styles.step, edit.quantity <= 1 && styles.dim]}><Text style={styles.stepText}>−</Text></Pressable>
                <Text testID="assisted-edit-quantity" accessibilityLiveRegion="polite" style={styles.quantity}>{edit.quantity}</Text>
                <Pressable testID="assisted-edit-quantity-plus" accessibilityRole="button" accessibilityLabel="Tăng số lượng" disabled={busy || edit.quantity >= QUANTITY_MAX}
                  accessibilityState={{ disabled: busy || edit.quantity >= QUANTITY_MAX }} onPress={() => patch({ quantity: Math.min(QUANTITY_MAX, edit.quantity + 1) })}
                  style={[styles.step, edit.quantity >= QUANTITY_MAX && styles.dim]}><Text style={styles.stepText}>+</Text></Pressable>
              </View> : null}
              <TextInput testID={`assisted-edit-description-${index}`} value={item.description} editable={!busy} multiline maxLength={VISIT_DESCRIPTION_MAX}
                onChangeText={(description) => { setFailure(null); patchItem(index, { description }); }} placeholder="Mô tả tình trạng của thiết bị" placeholderTextColor={colors.textSecondary}
                accessibilityLabel={several ? `Mô tả tình trạng máy ${index + 1}` : 'Mô tả tình trạng'} style={styles.input} />
            </View>
          </Section>
          {isCatalogV2ServiceCode(service?.code) ? <ServiceDeviceDetails serviceId={item.serviceId} deviceAttributes={item.attributes} selectedVariantCode={item.variantCode} disabled={busy}
            onChangeAttributes={(attributes) => patchItem(index, { attributes })} onChangeVariantCode={(variantCode) => patchItem(index, { variantCode })}
            onPreview={(preview) => setPreviews((current) => ({ ...current, [index]: preview }))} /> : null}
        </View>;
      })}

      <Section title="Ghi chú cho thợ (không bắt buộc)">
        <View style={styles.group}>
          <TextInput testID="assisted-edit-note" value={edit.note} editable={!busy} multiline maxLength={NOTE_MAX} onChangeText={(note) => patch({ note })}
            placeholder="Ví dụ: gọi trước khi đến" placeholderTextColor={colors.textSecondary} accessibilityLabel="Ghi chú cho thợ" style={styles.input} />
        </View>
      </Section>
    </> : null}
    {failure ? <ReadOnlyNotice tone="error">{failure}</ReadOnlyNotice> : null}
  </TaskScreenShell>;
}

const styles = StyleSheet.create({
  block: { gap: spacing.sm },
  heading: { color: colors.textSecondary, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  group: { gap: spacing.sm, paddingVertical: spacing.md },
  option: { minHeight: 48, justifyContent: 'center', gap: 2, padding: 12, borderWidth: 1, borderColor: colors.border, borderRadius: 12 },
  optionOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  strong: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  hint: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  warn: { color: colors.tone.warning.text, fontSize: 13, lineHeight: 18 },
  quantityRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  step: { width: 44, height: 44, borderRadius: 12, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  stepText: { color: colors.primaryStrong, fontSize: 20, lineHeight: 24, fontWeight: '700' },
  quantity: { minWidth: 36, textAlign: 'center', color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  input: { minHeight: 80, borderWidth: 1, borderColor: colors.border, borderRadius: 10, padding: spacing.sm, color: colors.text, fontSize: 15, lineHeight: 21, textAlignVertical: 'top' },
  link: { minHeight: 44, justifyContent: 'center' },
  linkText: { color: colors.primaryStrong, fontSize: 15, fontWeight: '600' },
  dim: { opacity: 0.5 },
});
