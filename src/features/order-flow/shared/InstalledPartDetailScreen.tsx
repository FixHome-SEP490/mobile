import React from 'react';
import { StyleSheet, View } from 'react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { isHistoricalOrder, type PartDeclarationView } from '../../../api/orders.api';
import { EvidencePhotoThumb } from '../../../components/technician/EvidencePhotoPreview';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { backFromFlow } from '../navigation/resume-order';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { serialText } from './InstalledPartsList';
import { NOT_OPENABLE } from './notice-copy';
import { partSourceLabel } from './PartDeclarationEditor';
import { DetailRow, ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';
import { useLoadUnloadedResources } from './useLoadUnloadedResources';

function oldPartText(part: PartDeclarationView): string {
  if (part.noOldPart) return 'Không có linh kiện cũ';
  if (part.oldPartDisposition === 'customer_kept') return 'Khách giữ';
  if (part.oldPartDisposition === 'technician_took') return 'Kỹ thuật viên mang đi';
  return 'Chưa ghi nhận';
}

/** Read-only record of one installed part: its facts and every photo taken for it. Same for the customer and the technician. */
export default function InstalledPartDetailScreen() {
  const { snapshot, loadResource } = useOrderSession();
  const navigation = useNavigation<any>();
  const declarationId = (useRoute<any>().params as { declarationId?: string } | undefined)?.declarationId;
  useLoadUnloadedResources(snapshot, ['parts'], loadResource);

  const orderValue = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  const order = orderValue && !isHistoricalOrder(orderValue) ? orderValue : null;
  const part = snapshot?.resources.parts.status === 'ready' ? snapshot.resources.parts.data.find(p => p.id === declarationId) : undefined;
  const bought = part?.source === 'technician_bought';
  const groups = part ? [
    { title: 'Linh kiện cũ đã tháo', photos: part.photos.partOld },
    { title: 'Linh kiện mới', photos: part.photos.partNew },
    { title: 'Đã lắp vào thiết bị kèm tem', photos: part.photos.partInstalled },
    { title: 'Hóa đơn mua linh kiện', photos: part.photos.partReceipt },
  ].filter(g => g.photos.length > 0) : [];

  return (
    <TaskScreenShell title="Chi tiết linh kiện" onBack={() => backFromFlow(navigation)}>
      {!order ? <ReadOnlyNotice>{NOT_OPENABLE}</ReadOnlyNotice> : null}
      {order && !part ? (
        <ReadOnlyNotice>{snapshot?.resources.parts.status === 'ready' ? 'Không tìm thấy hồ sơ của linh kiện này.' : 'Đang tải hồ sơ linh kiện…'}</ReadOnlyNotice>
      ) : null}
      {order && part ? (
        <>
          <Section title={part.name}>
            {part.brandModel ? <DetailRow label="Hãng / model" value={part.brandModel} /> : null}
            <DetailRow label="Số lượng" value={String(part.quantity)} />
            <DetailRow label="Nguồn linh kiện" value={partSourceLabel(part.source)} />
            {bought ? <DetailRow label="Giá tham khảo" value={formatVnd(part.referencePriceVnd)} /> : null}
            <DetailRow label="Serial" value={serialText(part)} />
            <DetailRow label="Linh kiện cũ" value={oldPartText(part)} />
            {part.note?.trim() ? <DetailRow label="Ghi chú" value={part.note.trim()} /> : null}
          </Section>
          {groups.map(g => (
            <Section key={g.title} title={g.title}>
              <View testID={`installed-part-photos-${g.title}`} style={styles.thumbRow}>
                {g.photos.map(p => <EvidencePhotoThumb key={p.id} uri={p.mediaUrl} label={`${part.name} · ${g.title}`} size={96} />)}
              </View>
            </Section>
          ))}
        </>
      ) : null}
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  thumbRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.sm, backgroundColor: colors.surface },
});
