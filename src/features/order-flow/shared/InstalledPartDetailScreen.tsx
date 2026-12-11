import React, { useState } from 'react';
import { Text, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { Package } from 'lucide-react-native';
import { isHistoricalOrder, type PartDeclarationView } from '../../../api/orders.api';
import PhotoDraftGallery from '../../../components/technician/PhotoDraftGallery';
import PillText from '../../../components/PillText';
import { iconStroke, lightTheme as colors } from '../../../constants/theme';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { PartMetaBox, StepHeader, partRecordStyles as rs } from '../technician/PartRecordsScreen';
import { serialText } from './InstalledPartsList';
import { NOT_OPENABLE } from './notice-copy';
import { ReadOnlyNotice, TaskScreenShell } from './TaskScreenShell';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';

function oldPartText(part: PartDeclarationView): string {
  if (part.noOldPart) return 'Không có linh kiện cũ';
  if (part.oldPartDisposition === 'customer_kept') return 'Khách giữ';
  if (part.oldPartDisposition === 'technician_took') return 'Kỹ thuật viên mang đi';
  return 'Chưa ghi nhận';
}

/** Read-only record of one installed part, laid out like the technician's record: summary card, then one card per kind of photo. */
export default function InstalledPartDetailScreen() {
  const { snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const declarationId = (useRoute<any>().params as { declarationId?: string } | undefined)?.declarationId;
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);
  const [photoIndex, setPhotoIndex] = useState<Record<string, number>>({});

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const part = snapshot?.resources.parts.status === 'ready' ? snapshot.resources.parts.data.find(p => p.id === declarationId) : undefined;
  const groups = part ? [
    { kind: 'old', title: 'Linh kiện cũ đã tháo', hint: 'Linh kiện vừa tháo ra khỏi thiết bị.', photos: part.photos.partOld },
    { kind: 'new', title: 'Linh kiện mới', hint: 'Nhãn, model và số serial của linh kiện mới.', photos: part.photos.partNew },
    { kind: 'installed', title: 'Đã lắp vào thiết bị kèm tem', hint: 'Vị trí lắp và tem của kỹ thuật viên.', photos: part.photos.partInstalled },
    { kind: 'receipt', title: 'Hóa đơn mua linh kiện', hint: 'Hóa đơn kỹ thuật viên đã mua linh kiện.', photos: part.photos.partReceipt },
  ].filter(g => g.photos.length > 0) : [];
  const tone = colors.tone.success;

  return (
    <TaskScreenShell title="Chi tiết linh kiện" onBack={() => backFromFlow(navigation)}>
      {!order ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {order && !part ? (
        <ReadOnlyNotice>{snapshot?.resources.parts.status === 'ready' ? 'Không tìm thấy hồ sơ của linh kiện này.' : 'Đang tải hồ sơ linh kiện…'}</ReadOnlyNotice>
      ) : null}
      {order && part ? (
        <View style={rs.detailWrap}>
          <View style={rs.card}>
            <View style={rs.cardHead}>
              <View style={rs.iconTile} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
                <Package size={18} strokeWidth={iconStroke} color={colors.primaryStrong} />
              </View>
              <Text accessibilityRole="header" style={[rs.partTitle, rs.listName]}>{part.name}</Text>
              <View style={[rs.badge, { backgroundColor: tone.bg }]}>
                <PillText style={[rs.badgeText, { color: tone.text }]}>Đã lắp</PillText>
              </View>
            </View>
            <PartMetaBox
              decl={part}
              includeNote
              extra={[{ label: 'Serial', value: serialText(part) }, { label: 'Linh kiện cũ', value: oldPartText(part) }]}
            />
          </View>
          {groups.map((g, i) => {
            const at = Math.min(photoIndex[g.kind] ?? 0, g.photos.length - 1);
            return (
              <View key={g.kind} testID={`installed-part-block-${g.kind}`} style={rs.card}>
                <StepHeader step={i + 1} title={g.title} hint={g.hint} done showStatus={false} />
                <PhotoDraftGallery
                  photos={g.photos.map(p => ({ uri: p.mediaUrl }))}
                  index={at}
                  onSelect={(next) => setPhotoIndex(prev => ({ ...prev, [g.kind]: next }))}
                  previewTestID={`installed-part-${g.kind}-preview`}
                  label={`${part.name} · ${g.title}`}
                />
              </View>
            );
          })}
        </View>
      ) : null}
    </TaskScreenShell>
  );
}
