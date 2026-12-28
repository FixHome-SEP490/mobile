import { useCallback, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { technicianCooperationApi } from '../api/technician-cooperation.api';
import { useAppTheme } from '../constants/theme';

/** After the technician stopped cooperating: no new jobs, the old ones go on (web jobs page). A failed read says nothing new. */
export default function CooperationExitedNotice({ onOpen }: { onOpen: () => void }) {
  const { colors } = useAppTheme();
  const [exited, setExited] = useState(false);
  useFocusEffect(useCallback(() => {
    let alive = true;
    technicianCooperationApi.getMine()
      .then((mine) => { if (alive) setExited(mine.state === 'EXITED'); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []));
  if (!exited) return null;
  return (
    <View testID="jobs-cooperation-exited" accessibilityLiveRegion="polite" style={[styles.box, { backgroundColor: colors.surface, borderColor: colors.border }]}>
      <Text style={[styles.text, { color: colors.text }]}>Bạn đã dừng hợp tác: không nhận đơn mới, việc đã nhận vẫn làm tiếp.</Text>
      <Pressable testID="jobs-cooperation-open" onPress={onOpen} accessibilityRole="button" style={styles.link}>
        <Text style={[styles.linkText, { color: colors.primaryStrong }]}>Xem việc còn lại</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  box: { marginHorizontal: 16, marginBottom: 8, paddingHorizontal: 16, paddingTop: 12, borderWidth: 1, borderRadius: 14 },
  text: { fontSize: 14, lineHeight: 20 },
  link: { alignSelf: 'flex-start', minHeight: 44, justifyContent: 'center' },
  linkText: { fontSize: 14, lineHeight: 20, fontWeight: '700' },
});
