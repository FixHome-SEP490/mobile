import React, { useState } from 'react';
import { ActivityIndicator, Image, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Camera } from 'lucide-react-native';
import { partRequestsApi, type PartRequest } from '../../../api/part-requests.api';
import { useAppTheme } from '../../../constants/theme';
import { formatVnd } from '../../../utils/format';
import { extractApiErrorMessage } from '../../../utils/input-validation';

type DeliveryConsentCardRequest = Pick<
  PartRequest,
  | 'id'
  | 'status'
  | 'w3DeliveryStage'
  | 'deliveryFeeStatus'
  | 'deliveryProposedShippingFee'
  | 'deliveryShippingNote'
  | 'deliveryCustomerConsentedAt'
  | 'deliveryTechnicianConsentedAt'
  | 'hasDeliveryDispatchPhoto'
  | 'deliveryCourierReference'
> & {
  shippingFee?: number;
  requestType?: PartRequest['requestType'];
  fulfillmentMethod?: PartRequest['fulfillmentMethod'];
};

export default function DeliveryFeeConsentCard({
  request,
  role,
  onChanged,
}: {
  request: DeliveryConsentCardRequest;
  role: 'customer' | 'technician';
  onChanged?: () => void;
}) {
  const { colors } = useAppTheme();
  const styles = getStyles(colors);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photoLoading, setPhotoLoading] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [photoModalVisible, setPhotoModalVisible] = useState(false);

  if (request.fulfillmentMethod !== 'delivery' || request.requestType === 'warranty' || request.w3DeliveryStage) {
    return null;
  }

  const feeStatus = request.deliveryFeeStatus ?? 'not_needed';
  const proposedFee = request.deliveryProposedShippingFee ?? request.shippingFee ?? 0;
  const ownConsented = role === 'customer' ? !!request.deliveryCustomerConsentedAt : !!request.deliveryTechnicianConsentedAt;
  const otherConsented = role === 'customer' ? !!request.deliveryTechnicianConsentedAt : !!request.deliveryCustomerConsentedAt;
  const status = String(request.status).toLowerCase();

  const stageText = (() => {
    if (status === 'received' || status === 'completed') return 'Kỹ thuật viên đã quét QR nhận linh kiện';
    if (status === 'delivering') return 'Đang giao hàng (đã có ảnh xác thực xuất kho)';
    if (status === 'ready') return 'Kho đã đóng gói & tạo mã QR, chờ bàn giao giao hàng';
    if (feeStatus === 'pending_consent') return 'Quản lý kho đề xuất điều chỉnh phí giao hàng, chờ Khách và Thợ đồng ý';
    if (feeStatus === 'rejected') return 'Phí giao đề xuất chưa được đồng ý, chờ quản lý kho điều chỉnh lại';
    return 'Kho đang tiếp nhận yêu cầu giao linh kiện';
  })();

  const respond = async (accepted: boolean) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await partRequestsApi.consentDeliveryFee(request.id, {
        accepted,
        expectedFee: proposedFee,
      });
      onChanged?.();
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Chưa ghi nhận được phản hồi phí giao.'));
    } finally {
      setBusy(false);
    }
  };

  const viewPhoto = async () => {
    if (photoLoading) return;
    if (photoUrl) {
      setPhotoModalVisible(true);
      return;
    }
    setPhotoLoading(true);
    setError(null);
    try {
      const res = await partRequestsApi.getDeliveryDispatchPhoto(request.id);
      setPhotoUrl(res.url);
      setPhotoModalVisible(true);
    } catch (err) {
      setError(extractApiErrorMessage(err, 'Chưa tải được ảnh xác thực giao hàng.'));
    } finally {
      setPhotoLoading(false);
    }
  };

  return (
    <View style={styles.box} testID={`delivery-fee-consent-${request.id}`}>
      <View style={styles.header}>
        <Text style={styles.title}>Giao linh kiện</Text>
        <Text style={styles.feeText}>{proposedFee > 0 ? formatVnd(proposedFee) : 'Miễn phí'}</Text>
      </View>
      <Text style={styles.meta}>{stageText}</Text>

      {feeStatus === 'pending_consent' && (
        <View style={styles.consentBox}>
          <Text style={styles.consentTitle}>Phí giao đề xuất mới: {formatVnd(proposedFee)}</Text>
          {!!request.deliveryShippingNote && <Text style={styles.meta}>Ghi chú kho: {request.deliveryShippingNote}</Text>}
          <Text style={styles.meta}>
            Khách hàng: {request.deliveryCustomerConsentedAt ? 'Đã đồng ý' : 'Chờ'} · Kỹ thuật viên: {request.deliveryTechnicianConsentedAt ? 'Đã đồng ý' : 'Chờ'}
          </Text>
          {!ownConsented ? (
            <View style={styles.btnRow}>
              <TouchableOpacity
                testID={`delivery-fee-accept-${request.id}`}
                accessibilityRole="button"
                disabled={busy}
                style={[styles.primaryBtn, busy && { opacity: 0.6 }]}
                onPress={() => void respond(true)}
              >
                {busy ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.primaryBtnText}>Đồng ý phí giao</Text>}
              </TouchableOpacity>
              <TouchableOpacity
                testID={`delivery-fee-reject-${request.id}`}
                accessibilityRole="button"
                disabled={busy}
                style={[styles.ghostBtn, busy && { opacity: 0.6 }]}
                onPress={() => void respond(false)}
              >
                <Text style={styles.ghostBtnText}>Chưa đồng ý</Text>
              </TouchableOpacity>
            </View>
          ) : !otherConsented ? (
            <Text style={[styles.meta, { color: colors.primaryStrong, fontWeight: '600' }]}>
              Bạn đã đồng ý. Đang chờ {role === 'customer' ? 'kỹ thuật viên' : 'khách hàng'} xác nhận.
            </Text>
          ) : null}
        </View>
      )}

      {!!request.deliveryCourierReference && (
        <Text style={styles.meta}>Mã vận đơn / Shipper: {request.deliveryCourierReference}</Text>
      )}

      {!!request.hasDeliveryDispatchPhoto && (
        <TouchableOpacity
          testID={`delivery-dispatch-photo-btn-${request.id}`}
          accessibilityRole="button"
          disabled={photoLoading}
          style={styles.photoBtn}
          onPress={() => void viewPhoto()}
        >
          {photoLoading ? (
            <ActivityIndicator size="small" color={colors.primaryStrong} />
          ) : (
            <Camera size={15} color={colors.primaryStrong} strokeWidth={1.75} />
          )}
          <Text style={styles.photoBtnText}>Xem ảnh xác thực giao hàng</Text>
        </TouchableOpacity>
      )}

      {!!error && <Text style={styles.error}>{error}</Text>}

      <Modal visible={photoModalVisible} transparent animationType="fade" onRequestClose={() => setPhotoModalVisible(false)}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <Text style={styles.title}>Ảnh xác thực giao hàng</Text>
            {!!photoUrl && <Image source={{ uri: photoUrl }} style={styles.modalImage} resizeMode="contain" />}
            <TouchableOpacity style={styles.primaryBtn} onPress={() => setPhotoModalVisible(false)} accessibilityRole="button">
              <Text style={styles.primaryBtnText}>Đóng</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const getStyles = (colors: any) =>
  StyleSheet.create({
    box: { gap: 6, padding: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
    header: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 },
    title: { fontSize: 14, fontWeight: '700', color: colors.text },
    feeText: { fontSize: 13, fontWeight: '700', color: colors.primaryStrong },
    meta: { fontSize: 13, lineHeight: 18, color: colors.textSecondary },
    consentBox: { gap: 6, padding: 10, borderRadius: 8, backgroundColor: colors.primarySoft },
    consentTitle: { fontSize: 13, fontWeight: '700', color: colors.text },
    btnRow: { flexDirection: 'row', gap: 8, marginTop: 4 },
    primaryBtn: { flex: 1, minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primaryStrong, paddingHorizontal: 12 },
    primaryBtnText: { color: '#fff', fontSize: 13, fontWeight: '700' },
    ghostBtn: { minHeight: 40, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: colors.border, paddingHorizontal: 12, backgroundColor: colors.surface },
    ghostBtnText: { color: colors.text, fontSize: 13, fontWeight: '600' },
    photoBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, minHeight: 38, borderRadius: 8, backgroundColor: colors.primarySoft, paddingHorizontal: 10 },
    photoBtnText: { color: colors.primaryStrong, fontSize: 13, fontWeight: '700' },
    error: { fontSize: 12, color: colors.danger },
    modalBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', alignItems: 'center', justifyContent: 'center', padding: 20 },
    modalCard: { width: '100%', backgroundColor: colors.surface, borderRadius: 14, padding: 16, gap: 12 },
    modalImage: { width: '100%', height: 280, borderRadius: 10, backgroundColor: colors.background },
  });
