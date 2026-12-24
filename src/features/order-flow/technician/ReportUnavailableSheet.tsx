import React, { useState } from 'react';
import { ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { WarrantyPhotos } from '../aftercare/WarrantyPhotos';
import { spacing, useAppTheme } from '../../../constants/theme';

export type UnavailableReason = 'busy' | 'sick' | 'on_leave' | 'other';
const REASONS: (readonly [UnavailableReason, string])[] = [
  ['busy', 'Đang bận việc khác'],
  ['sick', 'Bị ốm'],
  ['on_leave', 'Đang nghỉ phép'],
  ['other', 'Lý do khác'],
];

/** Mounted only while open, so it starts empty each time. The technician says why they cannot come; a manager judges it before anything changes for the customer. */
export default function ReportUnavailableSheet({ visible, busy, error, unfixable, onClose, onSend }: {
  visible: boolean; unfixable?: boolean; busy: boolean; error: string; onClose: () => void; onSend: (reason: UnavailableReason, note: string, photos: string[]) => void;
}) {
  const { colors } = useAppTheme();
  const [reason, setReason] = useState<UnavailableReason>('busy');
  const [note, setNote] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  // A reason without proof is only a claim: a note and at least one photo or document (medical note, leave request, the other job) are required.
  const disabled = busy || note.trim().length < 10 || photos.length < 1;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.root}>
        <Pressable accessibilityRole="button" accessibilityLabel="Đóng" style={styles.backdrop} onPress={onClose} />
        <ScrollView style={[styles.panel, { backgroundColor: colors.surface }]} contentContainerStyle={{ gap: 10 }} keyboardShouldPersistTaps="handled">
          <Text style={[styles.title, { color: colors.text }]}>{unfixable ? 'Báo không khắc phục được' : 'Báo không đến được'}</Text>
          {unfixable ? <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>Quản lý dịch vụ sẽ giao yêu cầu cho kỹ thuật viên khác. Chỉ khi cả hai đều không sửa được thì khách mới được hoàn tiền. Nếu yêu cầu được giao lại, phần tiền công ứng trước cho kỹ thuật viên mới (tối đa theo mức quy định) sẽ trừ vào ví của bạn.</Text> : <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18 }}>
            Quản lý dịch vụ sẽ xem lý do. Nếu hợp lệ, khách chọn lại buổi hẹn với bạn và bạn không bị trừ điểm. Nếu không, yêu cầu có thể giao cho kỹ thuật viên khác.
          </Text>}
          {unfixable ? null : REASONS.map(([value, label]) => (
            <Pressable
              key={value}
              testID={`unavailable-reason-${value}`}
              accessibilityRole="radio"
              accessibilityState={{ checked: reason === value }}
              onPress={() => setReason(value)}
              style={[styles.row, { borderColor: reason === value ? colors.primaryStrong : colors.border, backgroundColor: reason === value ? colors.primarySoft : colors.surface }]}
            >
              <Text style={{ color: reason === value ? colors.primaryStrong : colors.text, fontWeight: reason === value ? '700' : '500', fontSize: 14 }}>{label}</Text>
            </Pressable>
          ))}
          <TextInput
            testID="unavailable-note"
            accessibilityLabel="Ghi chú"
            placeholder="Mô tả ngắn gọn chuyện gì xảy ra (tối thiểu 10 ký tự)"
            placeholderTextColor={colors.muted}
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={500}
            style={[styles.input, { borderColor: colors.border, color: colors.text }]}
          />
          <Text style={{ color: colors.textSecondary, fontSize: 13 }}>{unfixable ? 'Đính kèm ít nhất một ảnh làm bằng chứng: ảnh hỏng hóc, linh kiện không thay được...' : 'Đính kèm ít nhất một ảnh làm bằng chứng: giấy khám, đơn nghỉ phép, ảnh chụp công việc đang làm...'}</Text>
          <WarrantyPhotos urls={photos} onChange={setPhotos} onUploaded={() => undefined} disabled={busy} max={3} />
          {error ? <Text accessibilityRole="alert" style={{ color: colors.tone.danger.text, fontSize: 13 }}>{error}</Text> : null}
          <Pressable
            testID="unavailable-send"
            accessibilityRole="button"
            disabled={disabled}
            onPress={() => onSend(reason, note.trim(), photos)}
            style={[styles.send, { backgroundColor: colors.primaryStrong, opacity: disabled ? 0.5 : 1 }]}
          >
            {busy ? <ActivityIndicator color="#FFFFFF" /> : <Text style={styles.sendText}>Gửi cho quản lý</Text>}
          </Pressable>
        </ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end' },
  backdrop: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, backgroundColor: 'rgba(15, 23, 42, 0.4)' },
  panel: { maxHeight: '88%', flexGrow: 0, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.lg },
  title: { fontSize: 17, fontWeight: '700' },
  row: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 14, minHeight: 48, justifyContent: 'center' },
  input: { borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10, minHeight: 64, textAlignVertical: 'top', fontSize: 14 },
  send: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  sendText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
