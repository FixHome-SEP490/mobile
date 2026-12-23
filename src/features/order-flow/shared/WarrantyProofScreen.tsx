import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { CheckCircle2 } from 'lucide-react-native';
import { useNavigation, useRoute } from '@react-navigation/native';
import { ordersApi, type WarrantyCustomerProof } from '../../../api/orders.api';
import { iconStroke, lightTheme as colors, spacing } from '../../../constants/theme';
import { vnDateTimeString } from '../../../utils/vn-time';
import { backFromFlow } from '../navigation/resume-order';
import { ReadOnlyNotice, Section, TaskScreenShell } from './TaskScreenShell';

type Seal = { url: string; name: string; status: string };
type Load = { status: 'loading' } | { status: 'error' } | { status: 'ready'; proof: WarrantyCustomerProof | null; seals: Seal[] };
const SEAL_TEXT: Record<string, string> = { intact: 'Tem còn nguyên', broken: 'Tem bị rách, bóc', missing: 'Không còn tem' };

/** What each group of photos is, in words the customer understands. */
const GROUPS = [
  { key: 'beforePhotos', title: 'Ảnh trước khi xử lý', hint: 'Hiện trạng thiết bị khi kỹ thuật viên vừa đến.' },
  { key: 'afterPhotos', title: 'Ảnh sau khi bảo hành', hint: 'Kết quả sau khi kỹ thuật viên xử lý xong.' },
] as const;

/** "Minh chứng hiện trường" of a warranty claim as its own page (the customer's view, read-only), like the order's photo page. */
export default function WarrantyProofScreen() {
  const navigation = useNavigation<any>();
  const claimId = (useRoute<any>().params as { claimId?: string } | undefined)?.claimId;
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [zoom, setZoom] = useState<{ url: string; label: string } | null>(null);
  useEffect(() => {
    let alive = true;
    (claimId ? ordersApi.getWarrantyClaim(claimId) : Promise.reject(new Error('missing claim')))
      .then(claim => {
        // Seal photos the technician took of each part are shown with the photos before the work.
        const parts = [...(claim?.originalPartRecords ?? []), ...(claim?.replacedPartRecords ?? [])];
        const seals = (claim?.partChecks ?? []).filter(c => /^https?:\/\//i.test(c.photoRef))
          .map(c => ({ url: c.photoRef, name: parts.find(p => p.id === c.declarationId)?.name ?? 'Linh kiện', status: SEAL_TEXT[c.sealStatus] ?? '' }));
        if (alive) setLoad({ status: 'ready', proof: claim?.proof ?? null, seals });
      })
      .catch(() => { if (alive) setLoad({ status: 'error' }); });
    return () => { alive = false; };
  }, [claimId]);
  const proof = load.status === 'ready' ? load.proof : null;
  const seals = load.status === 'ready' ? load.seals : [];
  const photoCount = proof ? proof.beforePhotos.length + proof.afterPhotos.length + seals.length : 0;
  return (
    <TaskScreenShell title="Minh chứng hiện trường" onBack={() => backFromFlow(navigation)}>
      {load.status === 'loading' ? <ActivityIndicator size="small" color={colors.primaryStrong} /> : null}
      {load.status === 'error' ? <ReadOnlyNotice tone="error">Không thể tải minh chứng. Vui lòng thử lại.</ReadOnlyNotice> : null}
      {load.status === 'ready' && !proof ? <ReadOnlyNotice>Chưa có minh chứng hiện trường cho yêu cầu này.</ReadOnlyNotice> : null}
      {proof ? (
        <>
          <Section title="Lịch trình của kỹ thuật viên">
            <View style={styles.meta}>
              {proof.enRouteAt ? <Text style={styles.metaText}>Xuất phát: <Text style={styles.metaValue}>{vnDateTimeString(proof.enRouteAt)}</Text></Text> : null}
              {proof.arrivedAt ? (
                <Text style={styles.metaText}>
                  Đã đến: <Text style={styles.metaValue}>{vnDateTimeString(proof.arrivedAt)}</Text>
                  {proof.distanceMeters !== null ? ` (cách điểm hẹn ${Math.round(proof.distanceMeters)} m)` : ''}
                </Text>
              ) : null}
              {proof.faceVerified ? (
                <View style={styles.verified}>
                  <CheckCircle2 size={14} strokeWidth={iconStroke} color={colors.tone.success.fg} />
                  <Text style={styles.verifiedText}>Đã xác minh khuôn mặt kỹ thuật viên</Text>
                </View>
              ) : null}
              {!proof.enRouteAt && !proof.arrivedAt && !proof.faceVerified ? <Text style={styles.metaText}>Chưa có thông tin di chuyển.</Text> : null}
            </View>
          </Section>
          {photoCount === 0 ? <ReadOnlyNotice>Kỹ thuật viên chưa gửi ảnh hiện trường.</ReadOnlyNotice> : null}
          {GROUPS.map(({ key, title, hint }) => {
            const urls = proof[key];
            const sealTiles = key === 'beforePhotos' ? seals : [];
            if (!urls.length && !sealTiles.length) return null;
            return (
              <Section key={key} title={`${title} (${urls.length + sealTiles.length})`}>
                <Text style={styles.hint}>{hint}</Text>
                <View style={styles.grid}>
                  {urls.map((url, index) => (
                    <Pressable key={url} accessibilityRole="button" accessibilityLabel={`Mở ${title.toLowerCase()} ${index + 1}`} onPress={() => setZoom({ url, label: `${title} ${index + 1}` })} style={styles.tile}>
                      <Image source={{ uri: url }} resizeMode="cover" style={styles.image} />
                    </Pressable>
                  ))}
                  {sealTiles.map(seal => (
                    <View key={seal.url} style={styles.sealTile}>
                      <Pressable accessibilityRole="button" accessibilityLabel={`Mở ảnh tem ${seal.name}`} onPress={() => setZoom({ url: seal.url, label: `Tem ${seal.name}` })} style={styles.tile2}>
                        <Image source={{ uri: seal.url }} resizeMode="cover" style={styles.image} />
                      </Pressable>
                      <Text style={styles.sealName} numberOfLines={1}>{`Tem: ${seal.name}`}</Text>
                      {seal.status ? <Text style={styles.sealStatus} numberOfLines={1}>{seal.status}</Text> : null}
                    </View>
                  ))}
                </View>
              </Section>
            );
          })}
        </>
      ) : null}
      <Modal visible={!!zoom} transparent animationType="fade" onRequestClose={() => setZoom(null)}>
        <Pressable accessibilityRole="button" accessibilityLabel="Đóng ảnh" onPress={() => setZoom(null)} style={styles.viewer}>
          <Text style={styles.viewerTitle} numberOfLines={1}>{zoom?.label}</Text>
          {zoom ? <Image source={{ uri: zoom.url }} resizeMode="contain" style={styles.viewerImage} accessibilityLabel={zoom.label} /> : null}
        </Pressable>
      </Modal>
    </TaskScreenShell>
  );
}

const styles = StyleSheet.create({
  meta: { gap: 6, paddingVertical: spacing.md },
  metaText: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  metaValue: { color: colors.text, fontWeight: '600' },
  verified: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  verifiedText: { color: colors.tone.success.text, fontSize: 13, fontWeight: '600' },
  hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18, paddingTop: spacing.sm },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, paddingVertical: spacing.md },
  tile: { width: '48%', backgroundColor: colors.background, borderRadius: 12, overflow: 'hidden' },
  image: { height: 112, width: '100%' },
  sealTile: { width: '48%', gap: 2 },
  tile2: { backgroundColor: colors.background, borderRadius: 12, overflow: 'hidden' },
  sealName: { color: colors.text, fontSize: 12, fontWeight: '600' },
  sealStatus: { color: colors.textSecondary, fontSize: 12 },
  viewer: { flex: 1, backgroundColor: 'rgba(0,0,0,0.92)', justifyContent: 'center', padding: spacing.md, gap: spacing.md },
  viewerTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  viewerImage: { width: '100%', height: '80%' },
});
