import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ordersApi } from '../../../api/orders.api';
import { InspectionFeeCheckbox } from '../../../components/InspectionFeeConsent';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../../../constants/keyboard';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useReduceMotion } from '../../../hooks/useReduceMotion';
import { newCommandId } from '../../../utils/command-id';
import { containsUnsafeText, extractApiErrorMessage, textLength } from '../../../utils/input-validation';
import { WarrantyPhotos } from '../aftercare/WarrantyPhotos';

export const REPORT_REASON_MIN = 10;
export const REPORT_REASON_MAX = 500;
export interface QuoteReportReceipt { supportCaseId: string; caseCode: string | null }

/** The case this quote is in: its code, "FixHome đang xem xét" and the way to the conversation. */
export function QuoteCaseCard({ receipt, text = 'FixHome đang xem xét', details = [] }: { receipt: QuoteReportReceipt; text?: string; details?: string[] }) {
  const navigation = useNavigation<any>();
  return (
    <View testID="quote-case-card" accessibilityLiveRegion="polite" style={styles.card}>
      <Text style={styles.strong}>{text}</Text>
      {receipt.caseCode ? <Text selectable style={styles.text}>{`Mã hồ sơ: ${receipt.caseCode}`}</Text> : null}
      {details.filter(Boolean).map(line => <Text key={line} style={styles.text}>{line}</Text>)}
      <Pressable testID="quote-case-chat" accessibilityRole="button" onPress={() => navigation.navigate('SupportCaseChat', { caseId: receipt.supportCaseId })} style={[styles.button, styles.plain]}>
        <Text style={styles.plainText}>Mở hội thoại</Text>
      </Pressable>
    </View>
  );
}

/**
 * Reports a quote to the manager: "Báo giá không hợp lý" (customer) or "Báo SM xem xét" (technician). It decides nothing
 * and moves no money. The same content sent again keeps its request id, so a lost answer never opens two cases.
 * With `target="additional_cost"`, `quotationId` is the id of that additional cost.
 */
export default function QuoteReportSheet({ quotationId, target = 'quotation', title, hint, items = [], visible, onClose, onReported }: {
  quotationId: string; target?: 'quotation' | 'additional_cost'; title: string; hint: string; items?: { id: string; name: string }[];
  visible: boolean; onClose: () => void; onReported: (receipt: QuoteReportReceipt) => void;
}) {
  const reduceMotion = useReduceMotion();
  const insets = useSafeAreaInsets();
  const [reason, setReason] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState('');
  const command = useRef<{ print: string; id: string } | null>(null);
  const lock = useRef(false);
  const text = reason.trim();
  const problem = text && !/[\p{L}\p{N}]/u.test(text) ? 'Lý do cần có chữ hoặc số, không chỉ emoji hay ký hiệu.'
    : containsUnsafeText(text) ? 'Lý do không được chứa ký tự điều khiển hay ký tự vô hình.'
      : textLength(text) < REPORT_REASON_MIN ? `Vui lòng nhập lý do từ ${REPORT_REASON_MIN} ký tự.` : '';
  /** After a report is sent the sheet starts empty next time (C20). */
  const resetForm = () => { setReason(''); setPicked([]); setPhotos([]); setTouched(false); setError(''); command.current = null; };

  const send = async () => {
    setTouched(true);
    if (lock.current || uploading || problem) return;
    lock.current = true;
    const print = JSON.stringify([target, quotationId, text, picked, photos]);
    if (command.current?.print !== print) command.current = { print, id: newCommandId() };
    setBusy(true); setError('');
    try {
      const receipt = await (target === 'additional_cost' ? ordersApi.reportAdditionalCost : ordersApi.reportQuotation)(quotationId, {
        requestId: command.current.id, reason: text, ...(picked.length ? { itemIds: picked } : {}), ...(photos.length ? { evidenceRefs: photos } : {}),
      });
      resetForm();
      onReported(receipt);
      onClose();
    } catch (e) {
      setError((e as { response?: unknown } | null)?.response
        ? extractApiErrorMessage(e, 'Chưa gửi được. Vui lòng thử lại.')
        : 'Chưa chắc đã gửi được. Bấm gửi lại, hệ thống sẽ không tạo trùng hồ sơ.');
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  const close = () => { if (!busy) onClose(); };

  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'slide'} onRequestClose={close}>
      <KeyboardAvoidingView style={styles.root} behavior={KEYBOARD_AVOIDING_BEHAVIOR}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Đóng" />
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) }]}>
          <Text accessibilityRole="header" style={styles.title}>{title}</Text>
          <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={styles.body}>
            <Text style={styles.text}>{hint}</Text>
            <Text style={styles.strong}>Lý do</Text>
            <TextInput testID="quote-report-reason" accessibilityLabel="Lý do" value={reason} onChangeText={setReason} editable={!busy} multiline
              maxLength={REPORT_REASON_MAX} placeholder="Ví dụ: giá linh kiện cao hơn nhiều nơi khác" placeholderTextColor={colors.muted} style={styles.input} />
            {touched && problem ? <Text accessibilityRole="alert" style={styles.error}>{problem}</Text> : null}
            {items.length ? <Text style={styles.strong}>Hạng mục cần xem lại (không bắt buộc)</Text> : null}
            {items.map(item => <InspectionFeeCheckbox key={item.id} testID={`quote-report-item-${item.id}`} label={item.name} disabled={busy}
              checked={picked.includes(item.id)} onToggle={() => setPicked(list => (list.includes(item.id) ? list.filter(id => id !== item.id) : [...list, item.id]))} />)}
            <Text style={styles.strong}>Ảnh (không bắt buộc)</Text>
            <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={() => undefined} onBusy={setUploading} disabled={busy} max={3} />
            {error ? <Text testID="quote-report-error" accessibilityRole="alert" style={styles.error}>{error}</Text> : null}
          </ScrollView>
          <Pressable testID="quote-report-send" accessibilityRole="button" accessibilityLabel={busy ? 'Đang gửi' : error ? 'Gửi lại' : 'Gửi FixHome xem xét'}
            accessibilityState={{ disabled: busy || uploading, busy }} disabled={busy || uploading}
            onPress={() => void send()} style={[styles.button, styles.primary, (busy || uploading) && styles.dim]}>
            <Text style={styles.primaryText}>{busy ? 'Đang gửi…' : uploading ? 'Đang tải ảnh…' : error ? 'Gửi lại' : 'Gửi FixHome xem xét'}</Text>
          </Pressable>
          <Pressable testID="quote-report-close" accessibilityRole="button" disabled={busy} onPress={close} style={styles.button}>
            <Text style={styles.plainText}>Đóng</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15, 23, 42, 0.45)' },
  sheet: { maxHeight: '88%', gap: spacing.sm, padding: spacing.md, borderTopLeftRadius: 20, borderTopRightRadius: 20, backgroundColor: colors.surface },
  card: { gap: spacing.sm, padding: spacing.md, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  title: { color: colors.text, fontSize: 18, lineHeight: 24, fontWeight: '700' },
  body: { gap: 12, paddingBottom: spacing.sm },
  text: { color: colors.textSecondary, fontSize: 14, lineHeight: 20 },
  strong: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '600' },
  error: { color: colors.tone.danger.text, fontSize: 14, lineHeight: 20 },
  input: { minHeight: 96, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, color: colors.text, fontSize: 16, textAlignVertical: 'top' },
  button: { minHeight: 48, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 14 },
  plain: { backgroundColor: colors.primarySoft },
  plainText: { color: colors.primaryStrong, fontSize: 15, lineHeight: 20, fontWeight: '600', textAlign: 'center' },
  primary: { backgroundColor: colors.primaryStrong },
  primaryText: { color: colors.surface, fontSize: 15, lineHeight: 20, fontWeight: '700', textAlign: 'center' },
  dim: { opacity: 0.5 },
});
