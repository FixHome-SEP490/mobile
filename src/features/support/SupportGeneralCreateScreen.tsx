import React, { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../../types';
import { supportCasesApi, type SupportGeneralCategory } from '../../api/support-cases.api';
import { useAuthStore } from '../../store/auth.store';
import { newCommandId } from '../../utils/command-id';
import { lightTheme as colors, spacing } from '../../constants/theme';
import { ReadOnlyNotice, Section, TaskScreenShell } from '../order-flow/shared/TaskScreenShell';
import {
  SUPPORT_MESSAGE_MAX, createFailure, generalCategoriesFor, generalCategoryLabel, supportMessageError, supportMessageLength,
} from './support-general';

type Nav = NativeStackNavigationProp<RootStackParamList>;

/** One `requestId` per content (E5): the same content sent again (after a lost answer) reuses it; any edit gets a new one. */
const fingerprint = (category: SupportGeneralCategory | null, message: string) => `${category ?? ''}\u0000${message.trim()}`;

/**
 * N01 "Liên hệ hỗ trợ FixHome": a general support case without an order (`POST /support/cases/general`). The text is also
 * the first chat message to FixHome. Text only: the backend takes no photos on this request, and the support chat is text
 * only, so no attachment is offered here.
 */
export default function SupportGeneralCreateScreen() {
  const navigation = useNavigation<Nav>();
  const route = useRoute<RouteProp<RootStackParamList, 'SupportGeneralCreate'>>();
  const role = useAuthStore((state) => state.user?.role) === 'technician' ? 'technician' as const : 'customer' as const;
  const categories = generalCategoriesFor(role);
  const preset = route.params?.category;
  const [category, setCategory] = useState<SupportGeneralCategory | null>(preset && categories.includes(preset) ? preset : null);
  const [message, setMessage] = useState('');
  const [touched, setTouched] = useState(false);
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const command = useRef<{ print: string; id: string } | null>(null);
  const done = useRef(false);
  // Locks a send synchronously: a second tap before the re-render must not post again.
  const sendingRef = useRef(false);

  const print = fingerprint(category, message);
  const messageError = supportMessageError(message);
  const categoryError = category ? null : 'Chọn nhóm vấn đề.';
  const isBlocked = blocked === print;
  const dirty = message.trim().length > 0;

  // Leaving with text typed asks first; a sent request or an empty form leaves at once.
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
    if (sendingRef.current || sending || isBlocked || messageError || !category) return;
    sendingRef.current = true;
    if (!command.current || command.current.print !== print) command.current = { print, id: newCommandId() };
    setSending(true);
    setFailure(null);
    try {
      const result = await supportCasesApi.createGeneral({ requestId: command.current.id, category, message });
      done.current = true;
      navigation.replace('SupportCaseStandalone', { caseId: result.item.id, notice: result.replayed ? 'replayed' : 'created' });
    } catch (error) {
      const outcome = createFailure(error, 'general');
      setFailure(outcome.message);
      if (outcome.blockContent) setBlocked(print);
      // Only an unclear result keeps the same requestId; a definite refusal sends the next try as a new request.
      if (!outcome.safeRetry && !outcome.blockContent) command.current = null;
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  return <TaskScreenShell title="Liên hệ hỗ trợ FixHome" onBack={() => navigation.goBack()} hideVisitPanel
    primary={{ label: sending ? 'Đang gửi yêu cầu…' : failure ? 'Gửi lại' : 'Gửi yêu cầu', loading: sending,
      disabled: sending || isBlocked, onPress: submit, testID: 'support-general-submit' }}>
    <Section title="Bạn cần hỗ trợ về">
      <View accessibilityRole="radiogroup" style={styles.choices}>
        {categories.map((key) => {
          const selected = category === key;
          return <Pressable key={key} testID={`support-general-category-${key}`} accessibilityRole="radio" accessibilityState={{ selected, disabled: sending }}
            disabled={sending} onPress={() => setCategory(key)} style={[styles.choice, selected && styles.choiceSelected]}>
            <View style={[styles.radio, selected && styles.radioSelected]}>{selected ? <View style={styles.radioDot} /> : null}</View>
            <Text style={styles.choiceText}>{generalCategoryLabel[key]}</Text>
          </Pressable>;
        })}
      </View>
    </Section>
    {touched && categoryError ? <Text style={styles.fieldError} accessibilityRole="alert">{categoryError}</Text> : null}

    <Section title="Mô tả">
      <TextInput testID="support-general-message" value={message} onChangeText={setMessage} editable={!sending}
        multiline maxLength={SUPPORT_MESSAGE_MAX} textAlignVertical="top" style={styles.input}
        placeholder="Mô tả vấn đề, thời điểm xảy ra, bạn đã thử những gì…" placeholderTextColor={colors.textSecondary}
        accessibilityLabel="Mô tả vấn đề cần hỗ trợ" />
      <View style={styles.counterRow}>
        <Text style={styles.hint}>Không ghi mật khẩu, mã OTP hay số thẻ.</Text>
        <Text style={styles.hint}>{supportMessageLength(message)}/{SUPPORT_MESSAGE_MAX}</Text>
      </View>
    </Section>
    {touched && messageError ? <Text style={styles.fieldError} accessibilityRole="alert">{messageError}</Text> : null}

    {failure ? <ReadOnlyNotice tone="error">{failure}</ReadOnlyNotice> : null}
    <ReadOnlyNotice>FixHome sẽ trả lời ngay trong yêu cầu này. Bạn sẽ nhận thông báo khi có tin mới.</ReadOnlyNotice>
  </TaskScreenShell>;
}

const styles = StyleSheet.create({
  choices: { paddingVertical: spacing.xs },
  choice: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: 8, borderRadius: 10 },
  choiceSelected: {},
  choiceText: { flex: 1, color: colors.text, fontSize: 15 },
  radio: { width: 22, height: 22, borderRadius: 11, borderWidth: 2, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  radioSelected: { borderColor: colors.primary },
  radioDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.primary },
  input: { minHeight: 140, paddingVertical: spacing.sm, color: colors.text, fontSize: 15, lineHeight: 22 },
  counterRow: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.sm, paddingBottom: spacing.sm },
  hint: { color: colors.textSecondary, fontSize: 13 },
  fieldError: { color: colors.tone.danger.text, fontSize: 13 },
});
