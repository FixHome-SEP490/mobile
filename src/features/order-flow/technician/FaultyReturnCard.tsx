import React, { useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import PillText from '../../../components/PillText';
import { spacing, useAppTheme, type ThemeColors } from '../../../constants/theme';
import { technicianWarrantyApi, type FaultyPartStatus, type TechnicianWarrantyClaim } from '../../../api/technician-warranty.api';
import { vnDateTimeString } from '../../../utils/vn-time';
import type { OrderPartReadModel } from '../domain/order-session.types';
import { WarrantyPhotos } from '../aftercare/WarrantyPhotos';
import { ReadOnlyNotice } from '../shared/TaskScreenShell';

// Same words as the web console and the technician web page.
export const FAULTY_STATUS_LABELS: Record<FaultyPartStatus, string> = {
  awaiting: 'Chờ nộp về kho', partial: 'Đã nhận một phần', received: 'Đã nhận, chờ gửi hãng', sent_to_manufacturer: 'Đã gửi hãng',
  manufacturer_accepted: 'Hãng chấp nhận, lỗi nhà sản xuất', manufacturer_rejected: 'Hãng từ chối, lỗi lắp đặt',
};

type Request = NonNullable<TechnicianWarrantyClaim['partRequest']>;

/** A warranty request as the order's parts list reads it, in the shape the card takes. */
export const faultyRequestOf = (req: OrderPartReadModel): Request => ({
  id: req.id, status: req.status, faultyReturnDueAt: req.faultyReturnDueAt ?? null, faultyReturnedAt: req.faultyReturnedAt ?? null,
  faultyReturnChargedAt: req.faultyReturnChargedAt ?? null, faultyInspectionResult: null,
  items: req.items.map(item => ({ id: item.id, name: item.partNameSnapshot, quantity: item.quantity, usageStatus: item.usageStatus, faultyStatus: item.faultyStatus ?? null, faultyReceivedQty: item.faultyReceivedQty ?? 0 })),
});

/** Replacements returned unused leave no faulty part to hand in. */
export const owedFaultyLines = (request: Pick<Request, 'items'>) => (request.items ?? []).filter(item => item.usageStatus !== 'returned');

/** Whether the faulty part of this warranty request still has to be handed in or counted in; the same rule on every screen. */
export const owesFaultyPart = (request?: Request | null) =>
  !!request && ['received', 'completed'].includes(request.status.toLowerCase()) && (!request.items?.length || owedFaultyLines(request).length > 0);

/** The faulty part of a warranty request: handed in here (warranty detail, parts screen, returns list). */
export function FaultyReturnCard({ request, onDone, now }: { request: Request; onDone: () => void | Promise<void>; now?: number }) {
  const { colors } = useAppTheme();
  const [openedAt] = useState(() => now ?? Date.now());
  const ui = useMemo(() => getStyles(colors), [colors]);
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (!owesFaultyPart(request)) return null;
  const lines = owedFaultyLines(request);
  // Only the warehouse counting units in stops the clock, so a reported hand-in is still overdue until then.
  const missing = !lines.length || lines.some(item => ['awaiting', 'partial'].includes(item.faultyStatus ?? 'awaiting'));
  const overdue = missing && !!request.faultyReturnDueAt && Date.parse(request.faultyReturnDueAt) < openedAt;
  const submit = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    try {
      await technicianWarrantyApi.returnFaultyPart(request.id, { note: note.trim() || undefined, evidenceRefs: photos.length ? photos : undefined });
      setOpen(false); setNote(''); setPhotos([]);
      await onDone();
    } catch { setError('Chưa ghi nhận được. Vui lòng thử lại.'); }
    finally { setBusy(false); }
  };
  return <View style={ui.card} testID="faulty-part-return">
    <Text accessibilityRole="header" style={ui.heading}>Nộp linh kiện hỏng về kho</Text>
    {request.faultyReturnedAt ? <>
      <ReadOnlyNotice>Đã nộp lúc {vnDateTimeString(request.faultyReturnedAt)}. {missing ? 'Chờ kho xác nhận đã nhận linh kiện hỏng.' : 'Kho đã nhận đủ linh kiện hỏng.'}</ReadOnlyNotice>
      {request.faultyReturnChargedAt && missing ? <ReadOnlyNotice tone="warning">Quá hạn nộp nên giá phần chưa được kho nhận đã bị trừ vào ví. Kho nhận linh kiện sẽ hoàn lại phần tương ứng.</ReadOnlyNotice> : null}
      {lines.filter(item => item.faultyStatus).map(item => <View key={item.id} accessible accessibilityLabel={`${item.name}: ${FAULTY_STATUS_LABELS[item.faultyStatus!]}, đã nhận ${item.faultyReceivedQty} trên ${item.quantity}`} style={ui.line}>
        <Text style={ui.lineName}>{item.name}</Text>
        <Text style={ui.lineMeta}>{FAULTY_STATUS_LABELS[item.faultyStatus!]} · Đã nhận {item.faultyReceivedQty}/{item.quantity}</Text>
      </View>)}
    </> : <>
      <ReadOnlyNotice tone={overdue || request.faultyReturnChargedAt ? 'warning' : 'info'}>{request.faultyReturnChargedAt ? 'Đã quá hạn nộp: tiền linh kiện chưa nhận đã tạm trừ ví và sẽ hoàn lại khi kho nhận đủ.' : overdue ? 'Đã quá hạn nộp về kho; tiền linh kiện có thể bị trừ vào ví.' : `Hạn nộp: ${request.faultyReturnDueAt ? vnDateTimeString(request.faultyReturnDueAt) : 'sau khi nhận linh kiện'}. Nộp trễ có thể bị trừ ví.`}</ReadOnlyNotice>
      {open ? <>
        <TextInput accessibilityLabel="Ghi chú nộp linh kiện hỏng" value={note} onChangeText={setNote} maxLength={500} placeholder="Ghi chú (không bắt buộc), ví dụ: đã giao thủ kho" placeholderTextColor={colors.textSecondary} style={ui.input} />
        <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={() => undefined} disabled={busy} />
        <View style={ui.row}>
          <Pressable accessibilityRole="button" accessibilityLabel="Hủy nộp linh kiện hỏng" disabled={busy} onPress={() => setOpen(false)} style={[ui.btn, ui.ghost]}><PillText style={ui.ghostText}>Hủy</PillText></Pressable>
          <Pressable accessibilityRole="button" accessibilityLabel="Xác nhận đã nộp linh kiện hỏng" disabled={busy} onPress={() => void submit()} style={[ui.btn, { opacity: busy ? 0.5 : 1 }]}><PillText style={ui.btnText}>{busy ? 'Đang ghi nhận…' : 'Xác nhận đã nộp'}</PillText></Pressable>
        </View>
      </> : <Pressable accessibilityRole="button" accessibilityLabel="Đã nộp linh kiện hỏng" onPress={() => setOpen(true)} style={ui.btn}><PillText style={ui.btnText}>Đã nộp linh kiện hỏng</PillText></Pressable>}
      {error ? <ReadOnlyNotice tone="error">{error}</ReadOnlyNotice> : null}
    </>}
  </View>;
}

const getStyles = (colors: ThemeColors) => StyleSheet.create({
  card: { backgroundColor: colors.surface, borderRadius: 16, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: 10 },
  heading: { color: colors.text, fontSize: 16, lineHeight: 22, fontWeight: '700' },
  line: { backgroundColor: colors.background, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, padding: 12, gap: 4 },
  lineName: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  lineMeta: { color: colors.textSecondary, fontSize: 13 },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: spacing.md, color: colors.text, backgroundColor: colors.background, fontSize: 15 },
  row: { flexDirection: 'row', gap: 8 },
  btn: { flex: 1, minHeight: 44, borderRadius: 12, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  btnText: { fontSize: 14, fontWeight: '700', color: colors.primaryStrong },
  ghost: { backgroundColor: colors.surface, borderColor: colors.border },
  ghostText: { fontSize: 14, fontWeight: '600', color: colors.text },
});
