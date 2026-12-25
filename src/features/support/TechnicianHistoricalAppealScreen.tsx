import React, { useEffect, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { supportCasesApi } from '../../api/support-cases.api';
import { newCommandId } from '../../utils/command-id';
import { lightTheme as colors, spacing } from '../../constants/theme';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from '../order-flow/shared/TaskScreenShell';
import { WarrantyPhotos } from '../order-flow/aftercare/WarrantyPhotos';
import { SUPPORT_MESSAGE_MAX, createFailure, supportMessageError } from './support-general';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/**
 * L03 "Khiếu nại sau hủy": a technician's appeal about a cancelled order he took and no longer handles
 * (`POST /support/cases/historical-appeals`). Opened only from that order's summary card. One open appeal per order: the
 * server returns the open one (`reused`), which then opens instead of a new case.
 */
export default function TechnicianHistoricalAppealScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<RootStackParamList, 'TechnicianHistoricalAppeal'>>();
  const serviceOrderId = route.params.serviceOrderId;
  const code = route.params.orderCode || serviceOrderId.slice(0, 8).toUpperCase();
  const [reason, setReason] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const command = useRef<{ print: string; id: string } | null>(null);
  const done = useRef(false);

  const text = reason.trim();
  const print = JSON.stringify([text, ...photos]); // the photos are part of what a repeated send must match
  const reasonError = supportMessageError(reason);
  const dirty = text.length > 0 || photos.length > 0;

  useEffect(() => navigation.addListener('beforeRemove', (event) => {
    if (done.current || !dirty || sending) return;
    event.preventDefault();
    Alert.alert('Bỏ nội dung đang soạn?', 'Nội dung bạn đã nhập sẽ không được lưu.', [
      { text: 'Ở lại', style: 'cancel' },
      { text: 'Bỏ', style: 'destructive', onPress: () => navigation.dispatch(event.data.action) },
    ]);
  }), [navigation, dirty, sending]);

  const submit = async () => {
    setTouched(true);
    if (sending || uploading || blocked === print || reasonError) return;
    if (!command.current || command.current.print !== print) command.current = { print, id: newCommandId() };
    setSending(true);
    setFailure(null);
    try {
      const result = await supportCasesApi.createHistoricalAppeal({ requestId: command.current.id, serviceOrderId, reason, ...(photos.length ? { evidenceRefs: photos } : {}) });
      done.current = true;
      navigation.replace('SupportCaseStandalone', {
        caseId: result.item.id, notice: result.reused ? 'reused' : result.replayed ? 'replayed' : 'created',
      });
    } catch (error) {
      const outcome = createFailure(error, 'appeal');
      setFailure(outcome.message);
      if (outcome.blockContent) setBlocked(print);
      if (!outcome.safeRetry && !outcome.blockContent) command.current = null;
    } finally {
      setSending(false);
    }
  };

  return <TaskScreenShell title="Khiếu nại sau hủy" onBack={() => navigation.goBack()} hideVisitPanel
    primary={{ label: sending ? 'Đang gửi yêu cầu…' : uploading ? 'Đang tải ảnh…' : failure ? 'Gửi lại' : 'Gửi khiếu nại', loading: sending,
      disabled: sending || uploading || blocked === print, onPress: submit, testID: 'historical-appeal-submit' }}>
    <Section title="Đơn đã hủy">
      <DetailRow label="Mã đơn" value={`#${code}`} />
    </Section>
    <Section title="Lý do khiếu nại">
      <TextInput testID="historical-appeal-reason" value={reason} onChangeText={setReason} editable={!sending}
        multiline maxLength={SUPPORT_MESSAGE_MAX} textAlignVertical="top" style={styles.input}
        placeholder="Ví dụ: tôi đã đến đúng giờ nhưng đơn bị hủy" placeholderTextColor={colors.textSecondary}
        accessibilityLabel="Lý do khiếu nại" />
      <View style={styles.counterRow}>
        <Text style={styles.hint}>Nội dung chỉ gửi tới FixHome, khách hàng không xem được.</Text>
        <Text style={styles.hint}>{text.length}/{SUPPORT_MESSAGE_MAX}</Text>
      </View>
    </Section>
    <Section title="Ảnh minh chứng (không bắt buộc)">
      <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={() => undefined} onBusy={setUploading} disabled={sending} max={3} />
    </Section>
    {touched && reasonError ? <Text style={styles.fieldError} accessibilityRole="alert">{reasonError}</Text> : null}
    {failure ? <ReadOnlyNotice tone="error">{failure}</ReadOnlyNotice> : null}
    <ReadOnlyNotice>Mỗi đơn chỉ có một khiếu nại đang mở. Nếu bạn đã gửi trước đó, ứng dụng mở lại khiếu nại đó{photos.length ? ' và không thêm ảnh ở đây vào' : ''}.</ReadOnlyNotice>
  </TaskScreenShell>;
}

const styles = StyleSheet.create({
  input: { minHeight: 140, paddingVertical: spacing.sm, color: colors.text, fontSize: 15, lineHeight: 22 },
  counterRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm, paddingBottom: spacing.sm },
  hint: { flexShrink: 1, color: colors.textSecondary, fontSize: 13 },
  fieldError: { color: colors.tone.danger.text, fontSize: 13 },
});
