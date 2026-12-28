import { useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../constants/keyboard';
import { useAppTheme } from '../constants/theme';
import { validateDescriptionText } from '../utils/input-validation';

/** Bottom sheet to correct what a request says before a technician accepts. Mount it when opened: it starts from `initial`. */
export default function BookingDescriptionSheet({
  initial, busy, error, animated, onSave, onClose,
}: {
  initial: string;
  busy: boolean;
  error: string | null;
  animated: boolean;
  onSave: (text: string) => void;
  onClose: () => void;
}) {
  const { colors } = useAppTheme();
  const [text, setText] = useState(initial);
  const trimmed = text.trim();
  const problem = trimmed ? validateDescriptionText(trimmed) : '';
  const blocked = busy || !trimmed || !!problem || trimmed === initial.trim();
  const close = () => { if (!busy) onClose(); };
  return (
    <Modal visible transparent animationType={animated ? 'slide' : 'none'} onRequestClose={close}>
      <KeyboardAvoidingView style={styles.root} behavior={KEYBOARD_AVOIDING_BEHAVIOR}>
        <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityRole="button" accessibilityLabel="Đóng" />
        <SafeAreaView edges={['bottom']} style={[styles.sheet, { backgroundColor: colors.surface }]}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={[styles.title, { color: colors.text }]}>Sửa mô tả</Text>
            <Pressable testID="description-close" accessibilityRole="button" accessibilityLabel="Đóng" onPress={close} disabled={busy} style={styles.close}>
              <X size={22} color={colors.text} />
            </Pressable>
          </View>
          <Text style={[styles.hint, { color: colors.textSecondary }]}>Lịch hẹn và lời mời đã gửi giữ nguyên.</Text>
          <TextInput
            testID="description-input"
            accessibilityLabel="Mô tả sự cố"
            value={text}
            onChangeText={setText}
            editable={!busy}
            maxLength={5000}
            multiline
            placeholder="Mô tả tình trạng để kỹ thuật viên nắm rõ"
            placeholderTextColor={colors.textSecondary}
            style={[styles.input, { color: colors.text, borderColor: colors.border }]}
          />
          {!!(problem || error) && <Text accessibilityRole="alert" style={[styles.error, { color: colors.error }]}>{problem || error}</Text>}
          <Pressable
            testID="description-save"
            accessibilityRole="button"
            accessibilityState={{ disabled: blocked, busy }}
            disabled={blocked}
            onPress={() => onSave(trimmed)}
            style={[styles.save, { backgroundColor: colors.primary, opacity: blocked ? 0.5 : 1 }]}
          >
            <Text style={styles.saveText}>{busy ? 'Đang lưu…' : 'Lưu mô tả'}</Text>
          </Pressable>
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.4)' },
  sheet: { maxHeight: '90%', borderTopLeftRadius: 20, borderTopRightRadius: 20, padding: 16, gap: 12 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  title: { flex: 1, fontSize: 18, lineHeight: 24, fontWeight: '800' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  hint: { fontSize: 13, lineHeight: 19 },
  input: { minHeight: 112, maxHeight: 240, borderWidth: 1, borderRadius: 12, padding: 12, fontSize: 15, lineHeight: 22, textAlignVertical: 'top' },
  error: { fontSize: 13, lineHeight: 19, fontWeight: '600' },
  save: { minHeight: 48, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  saveText: { color: '#FFFFFF', fontSize: 15, fontWeight: '700' },
});
