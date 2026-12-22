import React from 'react';
import { Image, Text, TouchableOpacity, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { EvidenceResponse, PartDeclarationView } from '../../../api/orders.api';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { visibleEvidence } from './order-detail-view-models';
import { ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';
import { vnDateTimeString } from '../../../utils/vn-time';
import { backFromFlow } from '../navigation/resume-order';

/** Photos of the job itself; a part's photos are grouped under that part, never mixed across parts. */
const JOB_LABEL: Record<string, string> = {
  BEFORE: 'Trước sửa chữa',
  AFTER: 'Sau sửa chữa',
  CHECKIN_FACE: 'Ảnh khuôn mặt',
};
const PART_LABEL: Record<string, string> = {
  PART_OLD: 'Linh kiện cũ đã tháo',
  PART_NEW: 'Linh kiện mới',
  PART_INSTALLED: 'Đã lắp kèm tem',
  PART_RECEIPT: 'Hóa đơn linh kiện',
};

/** Where a part's record comes from, so the original job and a warranty replacement are never read as one. */
function partTag(part: PartDeclarationView, all: readonly PartDeclarationView[]): string {
  if (!part.warrantyClaimId) return part.status === 'replaced' ? 'Đơn gốc · đã thay' : 'Đơn gốc';
  const old = all.find(p => p.id === part.replacesId);
  return old ? `Thay trong bảo hành, thay cho ${old.name}` : 'Thay trong bảo hành';
}

export default function EvidenceGalleryScreen() {
  const { key, snapshot, refresh, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const canRefresh = snapshot?.access === 'current' && !!key;
  const refreshing = snapshot?.order.status === 'loading' || snapshot?.resources.evidence.status === 'loading';
  const current = snapshot?.access === 'current' && snapshot.order.status === 'ready' && !!key;
  useLoadUnloadedResources(snapshot, ['evidence', 'parts'], loadResource);
  const resource = snapshot?.resources.evidence;
  const photos = current && resource?.status === 'ready' ? visibleEvidence(key!.role, resource.data) : [];
  const parts = snapshot?.resources.parts.status === 'ready' ? snapshot.resources.parts.data : [];
  const grid = (group: EvidenceResponse[], label: (type: string) => string) => (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.md }}>
      {group.map(photo => <TouchableOpacity key={photo.id} accessibilityRole="button" accessibilityLabel={`Mở ${label(photo.type).toLowerCase()}`}
        onPress={() => navigation.push('EvidenceViewer', { evidenceId: photo.id })} style={{ width: '48%', backgroundColor: colors.background, borderRadius: 12, overflow: 'hidden' }}>
        <Image source={{ uri: photo.mediaUrl }} resizeMode="cover" style={{ height: 112, width: '100%' }} />
        <Text style={{ color: colors.textSecondary, fontSize: 12, lineHeight: 16, padding: 6 }}>{vnDateTimeString(photo.capturedAt ?? photo.createdAt)}</Text>
      </TouchableOpacity>)}
    </View>
  );
  const subTitle = (text: string) => <Text style={{ color: colors.text, fontSize: 13, lineHeight: 18, fontWeight: '600', paddingTop: spacing.sm }}>{text}</Text>;
  const partPhotos = (id: string | null) => photos.filter(p => (p.partDeclarationId ?? null) === id && PART_LABEL[p.type]);
  const jobPhotos = photos.filter(p => !p.partDeclarationId || !PART_LABEL[p.type]);
  // A photo that names a part this order no longer lists still has to show somewhere.
  const knownParts = new Set(parts.map(p => p.id));
  const partsReady = snapshot?.resources.parts.status === 'ready';
  const orphans = !partsReady ? [] : photos.filter(p => PART_LABEL[p.type] && (!p.partDeclarationId || !knownParts.has(p.partDeclarationId)));
  const jobTypes = Object.keys(JOB_LABEL).concat(jobPhotos.some(p => !JOB_LABEL[p.type]) ? [''] : []);
  return <TaskScreenShell title="Ảnh và bằng chứng" onBack={() => backFromFlow(navigation)}
    secondary={{ label: 'Làm mới dữ liệu', testID: 'readonly-detail-refresh', disabled: !canRefresh || refreshing,
      onPress: () => { if (canRefresh && !refreshing) void refresh('manual'); } }}>
    {!current && <ReadOnlyNotice>{snapshot?.access === 'revoked' ? 'Quyền truy cập đã thay đổi; ảnh riêng của đơn không còn khả dụng.' : 'Ảnh chỉ tải sau khi quyền xem đơn hiện tại được xác minh.'}</ReadOnlyNotice>}
    {current && resource?.status === 'loading' && <ReadOnlyNotice>Đang tải ảnh từ máy chủ…</ReadOnlyNotice>}
    {current && resource?.status === 'error' && <ReadOnlyNotice>Chưa tải được ảnh. Dữ liệu lỗi không được xem như danh sách rỗng.</ReadOnlyNotice>}
    {current && resource?.status === 'ready' && photos.length === 0 && <ReadOnlyNotice>Đơn chưa có ảnh hiển thị cho tài khoản này.</ReadOnlyNotice>}
    {jobTypes.map(type => {
      const group = jobPhotos.filter(photo => (JOB_LABEL[photo.type] ? photo.type : '') === type);
      if (!group.length) return null;
      return <Section key={type || 'other'} title={`${JOB_LABEL[type] ?? 'Ảnh bổ sung'} (${group.length})`}>{grid(group, t => JOB_LABEL[t] ?? 'ảnh bổ sung')}</Section>;
    })}
    {parts.map(part => {
      const own = partPhotos(part.id);
      if (!own.length) return null;
      return <Section key={part.id} title={`${part.name} · ${partTag(part, parts)}`}>
        {Object.keys(PART_LABEL).map(type => {
          const group = own.filter(p => p.type === type);
          return group.length ? <View key={type}>{subTitle(`${PART_LABEL[type]} (${group.length})`)}{grid(group, t => `${part.name}, ${PART_LABEL[t]}`)}</View> : null;
        })}
      </Section>;
    })}
    {orphans.length > 0 && <Section title={`Ảnh linh kiện chưa gắn hồ sơ (${orphans.length})`}>
      <Text style={{ color: colors.textSecondary, fontSize: 13, lineHeight: 18, paddingTop: spacing.sm }}>Ảnh chụp cho linh kiện mà đơn không còn hồ sơ, thường là bản khai cũ chưa được duyệt.</Text>
      {Object.keys(PART_LABEL).map(type => {
        const group = orphans.filter(p => p.type === type);
        return group.length ? <View key={type}>{subTitle(`${PART_LABEL[type]} (${group.length})`)}{grid(group, t => PART_LABEL[t])}</View> : null;
      })}
    </Section>}
  </TaskScreenShell>;
}
