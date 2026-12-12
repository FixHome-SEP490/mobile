import React, { useState } from 'react';
import { Modal, ScrollView, Text, TouchableOpacity, View, ActivityIndicator } from 'react-native';
import { useAppTheme } from '../constants/theme';
import { DECLARATION_TEXT } from '../utils/technician-declaration';
import { CheckSquare, Square } from 'lucide-react-native';

export default function TechnicianDeclarationModal(props: React.ComponentProps<typeof DeclarationContent>) {
  return props.visible ? <DeclarationContent {...props} /> : null;
}

function DeclarationContent({ visible, loading, error, onCancel, onConfirm }: {
  visible: boolean; loading: boolean; error?: string; onCancel: () => void; onConfirm: () => void;
}) {
  const { colors } = useAppTheme();
  const [accepted, setAccepted] = useState(false);
  return <Modal visible={visible} transparent animationType="fade" onRequestClose={() => { if (!loading) onCancel(); }}>
    <View style={{ flex: 1, justifyContent: 'center', padding: 24, backgroundColor: `${colors.text}99` }}>
      <View accessibilityViewIsModal style={{ backgroundColor: colors.background, borderRadius: 20, padding: 24, maxHeight: '90%' }}>
        <ScrollView>
          <Text accessibilityRole="header" style={{ color: colors.text, fontSize: 20, fontWeight: '600', marginBottom: 16 }}>Cam kết thông tin trung thực</Text>
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 22 }}>{DECLARATION_TEXT}</Text>
          <TouchableOpacity accessibilityRole="checkbox" accessibilityState={{ checked: accepted, disabled: loading }}
            disabled={loading} onPress={() => setAccepted(!accepted)} style={{ minHeight: 48, paddingVertical: 16, flexDirection: 'row', gap: 12, alignItems: 'center' }}>
            {accepted ? <CheckSquare size={24} color={colors.primaryStrong} /> : <Square size={24} color={colors.textSecondary} />}
            <Text style={{ color: colors.primaryStrong, fontSize: 14, flex: 1 }}>Tôi đã đọc và đồng ý với nội dung cam kết.</Text>
          </TouchableOpacity>
          {!!error && <Text accessibilityRole="alert" style={{ color: colors.error, marginBottom: 12 }}>{error}</Text>}
          <TouchableOpacity accessibilityRole="button" disabled={loading} onPress={onCancel} style={{ minHeight: 48, justifyContent: 'center' }}>
            <Text style={{ color: colors.text, textAlign: 'center' }}>Kiểm tra lại</Text>
          </TouchableOpacity>
          <TouchableOpacity accessibilityRole="button" accessibilityState={{ disabled: !accepted || loading, busy: loading }}
            disabled={!accepted || loading} onPress={() => { if (accepted && !loading) onConfirm(); }}
            style={{ minHeight: 48, padding: 12, borderRadius: 14, justifyContent: 'center', backgroundColor: colors.primaryStrong, opacity: !accepted || loading ? 0.5 : 1 }}>
            {loading ? <ActivityIndicator color={colors.surface} /> : <Text style={{ color: colors.surface, textAlign: 'center', fontWeight: '600' }}>Đồng ý và tiếp tục</Text>}
          </TouchableOpacity>
        </ScrollView>
      </View>
    </View>
  </Modal>;
}
