import React from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { visibleEvidence } from './order-detail-view-models';
import { ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { vnDateTimeString } from '../../../utils/vn-time';
import { backFromFlow } from '../navigation/resume-order';

const typeLabel: Record<string, string> = {
  BEFORE: 'Trước sửa chữa',
  AFTER: 'Sau sửa chữa',
  CHECKIN_FACE: 'Ảnh khuôn mặt',
  PART_OLD: 'Linh kiện cũ',
  PART_NEW: 'Linh kiện mới',
  PART_INSTALLED: 'Linh kiện đã lắp',
  PART_RECEIPT: 'Hóa đơn linh kiện',
};

export default function EvidenceGalleryScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const canRefresh = snapshot?.access === 'current' && !!key;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.evidence.status === 'loading';
  const current = snapshot?.access === 'current' && snapshot.order.status === 'ready' && !!key;
  useLoadUnloadedResources(snapshot, ['evidence'], loadResource);
  const resource = snapshot?.resources.evidence;
  const photos = current && resource?.status === 'ready' ? visibleEvidence(key!.role, resource.data) : [];
  return <TaskScreenShell title="Ảnh và bằng chứng" onBack={() => backFromFlow(navigation)}
    secondary={{ label: 'Làm mới dữ liệu', testID: 'readonly-detail-refresh', disabled: !canRefresh || refreshing,
      onPress: () => { if (canRefresh && !refreshing) void refresh('manual'); } }}>
    {!current && <ReadOnlyNotice>{snapshot?.access === 'revoked' ? 'Quyền truy cập đã thay đổi; ảnh riêng của đơn không còn khả dụng.' : 'Ảnh chỉ tải sau khi quyền xem đơn hiện tại được xác minh.'}</ReadOnlyNotice>}
    {current && resource?.status === 'loading' && <ReadOnlyNotice>Đang tải ảnh từ máy chủ…</ReadOnlyNotice>}
    {current && resource?.status === 'error' && <ReadOnlyNotice>Chưa tải được ảnh. Dữ liệu lỗi không được xem như danh sách rỗng.</ReadOnlyNotice>}
    {current && resource?.status === 'ready' && photos.length === 0 && <ReadOnlyNotice>Đơn chưa có ảnh hiển thị cho tài khoản này.</ReadOnlyNotice>}
    {Object.keys(typeLabel).concat(photos.some(p => !typeLabel[p.type]) ? [''] : []).map(type => {
      const group = photos.filter(photo => (typeLabel[photo.type] ? photo.type : '') === type);
      if (!group.length) return null;
      return <Section key={type || 'other'} title={`${typeLabel[type] ?? 'Ảnh bổ sung'} (${group.length})`}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.md }}>
          {group.map(photo => <TouchableOpacity key={photo.id} accessibilityRole="button" accessibilityLabel={`Mở ${(typeLabel[photo.type] ?? 'ảnh bổ sung').toLowerCase()}`}
            onPress={() => navigation.push('EvidenceViewer', { evidenceId: photo.id })} style={{ width: '48%', backgroundColor: colors.background, borderRadius: 12, overflow: 'hidden' }}>
            <Image source={{ uri: photo.mediaUrl }} resizeMode="cover" style={{ height: 112, width: '100%' }} />
            <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 16, padding: 6 }}>{vnDateTimeString(photo.capturedAt ?? photo.createdAt)}</Text>
          </TouchableOpacity>)}
        </View>
      </Section>;
    })}
  </TaskScreenShell>;
}
