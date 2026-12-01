// src/screens/technician/technician-parts-section.tsx
//
// Mirrors web/src/components/TechnicianPartsSection.vue: pre-repair parts request
// (predict + request before driving out) and the receive/usage flow shared with
// mid-repair "additional" parts requests (those are created server-side once a
// customer approves an additional-cost proposal that contains FixHome parts —
// see technician-additional-cost-create.ts).
import React, { useEffect, useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TextInput,
  TouchableOpacity,
  ActivityIndicator,
  Modal,
  Alert,
} from 'react-native';
import { AlertCircle, CheckCircle2, Minus, Navigation, Phone, Plus, QrCode, RefreshCw, Send, Trash2, X, Package } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useAppTheme } from '../../constants/theme';
import {
  partRequestsApi, partReturnsApi, canReceivePickup, displayPartRequestStatus, warehouseDistanceText, warehouseStatusText, type WarehouseAllocation, canDeclareMoreQty, createIdempotencyKey, isPartReturnsUnavailableError, partReturnStatusText, pendingDeclaredQty, usedQtyRange,
  type PartRequest, type FulfillmentMethod, type PartCustodyReturnRecord,
} from '../../api/part-requests.api';
import { partsCatalogApi, type FixHomePart } from '../../api/parts-catalog.api';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { formatVnd } from '../../utils/format';

import { vnDateTimeString } from '../../utils/vn-time';
import { mapsUrl, openExternal, telUrl } from '../../utils/external-links';
import DeliveryFeeConsentCard from '../../features/order-flow/shared/DeliveryFeeConsentCard';
import PillText from '../../components/PillText';

const VN_DATETIME = { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' } as const;
const CATEGORY_TABS = [
  { label: 'Tất cả', value: '' },
  { label: 'Điều hòa / Máy lạnh', value: 'Điều hòa' },
  { label: 'Máy giặt', value: 'Máy giặt' },
  { label: 'Tủ lạnh', value: 'Tủ lạnh' },
  { label: 'Bình nóng lạnh', value: 'Bình nóng lạnh' },
  { label: 'Quạt / Khác', value: 'Quạt' },
];

interface SelectedPartItem {
  partCatalogId: string;
  partName: string;
  sku: string | null;
  price: number;
  warrantyDays: number | null;
  quantity: number;
  note: string;
}

function warrantyBadge(days?: number | null): string {
  if (days && days > 0) {
    if (days >= 360) return `BH ${Math.round(days / 365)} năm`;
    if (days >= 30) return `BH ${Math.round(days / 30)} tháng`;
    return `BH ${days} ngày`;
  }
  return 'BH chính hãng';
}

function statusLabel(status: PartRequest['status']): string {
  switch (status) {
    case 'requested': return 'Đã gửi - Chờ kho chuẩn bị';
    case 'ready': return 'Sẵn sàng nhận';
    case 'delivering': return 'Đang giao hàng';
    case 'received': return 'Đã nhận linh kiện';
    case 'completed': return 'Đã hoàn thành';
    case 'cancelled': return 'Đã hủy';
    default: return status;
  }
}

function statusColor(status: PartRequest['status'], colors: any): string {
  switch (status) {
    case 'requested': return colors.tone.warning.text;
    case 'ready': return colors.tone.repair.text;
    case 'delivering': return colors.tone.violet.text;
    case 'received': return colors.tone.success.text;
    default: return colors.tone.neutral.text;
  }
}

function errorMessage(err: unknown, fallback: string): string {
  return extractApiErrorMessage(err, fallback);
}

export default function TechnicianPartsSection({ orderId, orderStatus, refreshKey = 0 }: { orderId: string; orderStatus: string; refreshKey?: number }) {
  const { colors } = useAppTheme();
  const styles = getStyles(colors);
  const [loading, setLoading] = useState(true);
  const [partRequests, setPartRequests] = useState<PartRequest[]>([]);
  const [partsMap, setPartsMap] = useState<Record<string, FixHomePart>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);

  const isAccepted = orderStatus.toUpperCase() === 'ACCEPTED';
  const isUnderRepair = orderStatus.toUpperCase() === 'UNDER_REPAIR';
  const hasActivePreRepair = partRequests.some((pr) => pr.requestType === 'pre_repair' && pr.status !== 'cancelled');

  const [showCreateForm, setShowCreateForm] = useState(false);
  const [fulfillmentMethod, setFulfillmentMethod] = useState<FulfillmentMethod>('pickup');
  const [requestReason, setRequestReason] = useState('');
  const [selectedItems, setSelectedItems] = useState<SelectedPartItem[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [activeCategory, setActiveCategory] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState<FixHomePart[]>([]);
  const [selectedPart, setSelectedPart] = useState<FixHomePart | null>(null);
  const [selectedQuantity, setSelectedQuantity] = useState(1);
  const [itemNote, setItemNote] = useState('');
  const searchDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [receivingId, setReceivingId] = useState<string | null>(null);
  // W2 PICKUP: allocated warehouse per request (null = loading, 'error' = not checked: no receive then).
  const [allocations, setAllocations] = useState<Record<string, WarehouseAllocation | 'error' | null>>({});
  // Latest-load wins; a plain holder (not a ref) so render never reads it.
  const [allocationTicket] = useState(() => ({ current: 0 }));
  const loadAllocations = async (records: PartRequest[]) => {
    const mine = ++allocationTicket.current;
    const routed = records.filter((pr) =>
      (pr.fulfillmentMethod === 'pickup' || (pr.fulfillmentMethod === 'delivery' && !pr.w3DeliveryStage && pr.requestType !== 'warranty'))
      && pr.status !== 'cancelled');
    setAllocations(Object.fromEntries(routed.map((pr) => [pr.id, null])));
    const entries = await Promise.all(routed.map(async (pr) => {
      try { return [pr.id, await partRequestsApi.getWarehouseAllocation(pr.id)] as const; } catch { return [pr.id, 'error' as const] as const; }
    }));
    if (mine === allocationTicket.current) setAllocations(Object.fromEntries(entries));
  };
  const [stoppingId, setStoppingId] = useState<string | null>(null);
  const stopUnavailablePreRepair = async (pr: PartRequest) => {
    if (stoppingId || pr.requestType !== 'pre_repair' || pr.status !== 'requested' || (allocations[pr.id] as WarehouseAllocation | null | undefined)?.status !== 'stock_unavailable') return;
    setStoppingId(pr.id);
    setActionError(null);
    setActionSuccess(null);
    try {
      await partRequestsApi.cancel(pr.id, 'Kho FixHome không đủ linh kiện; kỹ thuật viên tự chuẩn bị.');
      setActionSuccess('Đã dừng yêu cầu lấy từ kho. Hãy tự chuẩn bị; hệ thống không tự tính phí linh kiện tự mua.');
      await loadPartRequests();
    } catch (err) {
      setActionError(errorMessage(err, 'Chưa hủy được yêu cầu kho, vui lòng thử lại.'));
    } finally {
      setStoppingId(null);
    }
  };
  const [qrTokenInput, setQrTokenInput] = useState('');
  const [scanningFor, setScanningFor] = useState<string | null>(null);
  const [updatingItemId, setUpdatingItemId] = useState<string | null>(null);
  const [cameraPermission, requestCameraPermission] = useCameraPermissions();

  // P1 custody (owner lock 19/10/2026): what this order still owes back to FixHome. With the feature off
  // the GET fails with 403/404/501/503 and the return UI stays hidden.
  const [returns, setReturns] = useState<Record<string, PartCustodyReturnRecord>>({});
  const [declareItemId, setDeclareItemId] = useState<string | null>(null);
  const [declareQty, setDeclareQty] = useState(1);
  const [declaring, setDeclaring] = useState(false);
  // Actual used quantity of a custody line (BE 20/10/2026): e.g. issued 3, used 1, return due 2.
  const [usageEditId, setUsageEditId] = useState<string | null>(null);
  const [usageQty, setUsageQty] = useState(0);
  const [savingUsage, setSavingUsage] = useState(false);
  const loadReturns = async () => {
    try {
      const list = await partReturnsApi.getByOrderId(orderId);
      setReturns(Object.fromEntries(list.map((r) => [r.partRequestItemId, r])));
    } catch (err) {
      setReturns({});
      if (!isPartReturnsUnavailableError(err)) setActionError(errorMessage(err, 'Chưa tải được số liệu hoàn trả linh kiện.'));
    }
  };
  const submitDeclare = async (requestId: string, record: PartCustodyReturnRecord) => {
    const max = canDeclareMoreQty(record);
    if (declaring || !Number.isInteger(declareQty) || declareQty < 1 || declareQty > max) return;
    setDeclaring(true);
    setActionError(null);
    try {
      await partReturnsApi.declare(requestId, record.partRequestItemId, {
        quantity: declareQty, expectedVersion: record.version, idempotencyKey: createIdempotencyKey('declare'),
      });
      setDeclareItemId(null);
      setActionSuccess('Đã gửi khai trả linh kiện. Quản lý dịch vụ sẽ nhận và xác nhận số lượng thực tế.');
      await loadPartRequests();
    } catch (err) {
      setActionError(errorMessage(err, 'Không gửi được khai trả linh kiện. Vui lòng thử lại.'));
      // Stale version (someone else just updated it): read the numbers again before retrying.
      if ((err as { response?: { status?: number } } | null)?.response?.status === 409) await loadReturns();
    } finally {
      setDeclaring(false);
    }
  };

  const submitUsedQty = async (requestId: string, record: PartCustodyReturnRecord) => {
    const { min, max } = usedQtyRange(record);
    if (savingUsage || !Number.isInteger(usageQty) || usageQty < min || usageQty > max
      || (record.usageRecorded && usageQty === record.usedQty)) return;
    setSavingUsage(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await partRequestsApi.updateItemUsage(requestId, record.partRequestItemId, {
        usageStatus: usageQty > 0 ? 'used' : 'returned',
        usedQty: usageQty,
        expectedVersion: record.version,
        idempotencyKey: createIdempotencyKey('parts-used'),
      });
      setUsageEditId(null);
      setActionSuccess(`Đã ghi nhận dùng ${usageQty}, cần trả ${record.issuedQty - usageQty} linh kiện.`);
      await loadPartRequests();
    } catch (err) {
      setActionError(errorMessage(err, 'Không ghi nhận được số lượng đã dùng. Vui lòng thử lại.'));
      // Stale version or a quantity decided elsewhere: read the numbers again before retrying.
      setUsageEditId(null);
      await loadReturns();
    } finally {
      setSavingUsage(false);
    }
  };

  const loadPartRequests = async (quiet = false) => {
    try {
      if (!quiet) setLoading(true);
      const records = await partRequestsApi.getByOrderId(orderId);
      setPartRequests(records);
      void loadReturns();
      void loadAllocations(records);
    } catch (err) {
      setActionError(errorMessage(err, 'Không thể tải danh sách yêu cầu linh kiện.'));
    } finally {
      setLoading(false);
    }
  };

  const runSearch = async (query: string, category: string) => {
    const effective = query.trim() || category;
    if (!effective) {
      setSearchResults([]);
      return;
    }
    setSearching(true);
    try {
      const res = await partsCatalogApi.getCatalog({ search: effective, limit: 50 });
      setSearchResults(res.data);
      setPartsMap((prev) => {
        const next = { ...prev };
        for (const p of res.data) next[p.id] = p;
        return next;
      });
    } catch {
      setSearchResults([]);
    } finally {
      setSearching(false);
    }
  };

  useEffect(() => {
    void loadPartRequests(refreshKey > 0);
    // refreshKey: a part request of this order changed on the server (PO 18/10/2026).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId, refreshKey]);

  const onSearchChange = (text: string) => {
    setSearchQuery(text);
    if (searchDebounceRef.current) clearTimeout(searchDebounceRef.current);
    searchDebounceRef.current = setTimeout(() => void runSearch(text, activeCategory), 250);
  };

  const selectCategory = (value: string) => {
    setActiveCategory(value);
    void runSearch(searchQuery, value);
  };

  const selectPartForForm = (part: FixHomePart) => {
    setSelectedPart(part);
    setSelectedQuantity(1);
    setItemNote('');
    setSearchResults([]);
  };

  const addItemToForm = () => {
    if (!selectedPart) return;
    const part = selectedPart;
    setSelectedItems((prev) => {
      const idx = prev.findIndex((i) => i.partCatalogId === part.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = { ...next[idx], quantity: next[idx].quantity + Math.max(1, selectedQuantity) };
        return next;
      }
      return [
        ...prev,
        {
          partCatalogId: part.id,
          partName: part.name,
          sku: part.sku,
          price: part.sellingPrice,
          warrantyDays: part.warrantyDays,
          quantity: Math.max(1, selectedQuantity),
          note: itemNote.trim(),
        },
      ];
    });
    setSelectedPart(null);
    setSelectedQuantity(1);
    setItemNote('');
  };

  const removeItem = (partCatalogId: string) => {
    setSelectedItems((prev) => prev.filter((i) => i.partCatalogId !== partCatalogId));
  };

  const adjustQuantity = (partCatalogId: string, delta: number) => {
    setSelectedItems((prev) =>
      prev
        .map((i) => (i.partCatalogId === partCatalogId ? { ...i, quantity: i.quantity + delta } : i))
        .filter((i) => i.quantity > 0),
    );
  };

  const submitPreRepairRequest = async () => {
    if (selectedItems.length === 0) {
      setActionError('Vui lòng chọn ít nhất 1 linh kiện từ danh mục FixHome.');
      return;
    }
    setSubmitting(true);
    setActionError(null);
    setActionSuccess(null);
    try {
      await partRequestsApi.createPreRepair(orderId, {
        items: selectedItems.map((i) => ({ partCatalogId: i.partCatalogId, quantity: i.quantity, note: i.note || undefined })),
        fulfillmentMethod,
        reason: requestReason.trim() || 'Linh kiện dự kiến trước khi đi kiểm tra',
      });
      setActionSuccess('Đã gửi yêu cầu linh kiện dự kiến tới Quản lý dịch vụ!');
      setShowCreateForm(false);
      setSelectedItems([]);
      setRequestReason('');
      await loadPartRequests();
    } catch (err) {
      setActionError(errorMessage(err, 'Không thể tạo yêu cầu linh kiện.'));
    } finally {
      setSubmitting(false);
    }
  };

  const confirmReceive = async (requestId: string, token: string) => {
    if (!token.trim()) {
      setActionError('Vui lòng nhập hoặc quét mã QR.');
      return;
    }
    setActionError(null);
    setActionSuccess(null);
    try {
      await partRequestsApi.receiveByQr(requestId, token.trim());
      setActionSuccess('Xác nhận nhận linh kiện thành công! Giờ bạn có thể tiến hành sửa chữa.');
      setReceivingId(null);
      setQrTokenInput('');
      await loadPartRequests();
    } catch (err) {
      setActionError(errorMessage(err, 'Mã QR không hợp lệ hoặc không khớp.'));
      void loadPartRequests();
    }
  };

  const openScanner = async (requestId: string) => {
    if (!cameraPermission?.granted) {
      const res = await requestCameraPermission();
      if (!res.granted) {
        Alert.alert('Cần quyền camera', 'Hãy cấp quyền camera để quét mã QR nhận linh kiện, hoặc nhập mã thủ công.');
        return;
      }
    }
    setScanningFor(requestId);
  };

  const onBarcodeScanned = (result: BarcodeScanningResult) => {
    const requestId = scanningFor;
    setScanningFor(null);
    if (!requestId) return;
    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    void confirmReceive(requestId, result.data);
  };

  const handleUpdateUsage = async (requestId: string, itemId: string, status: 'used' | 'returned') => {
    setUpdatingItemId(itemId);
    setActionError(null);
    try {
      await partRequestsApi.updateItemUsage(requestId, itemId, status);
      setActionSuccess(status === 'used' ? 'Đã ghi nhận linh kiện ĐÃ DÙNG.' : 'Đã ghi nhận linh kiện HOÀN TRẢ.');
      await loadPartRequests();
    } catch (err) {
      setActionError(errorMessage(err, 'Không thể cập nhật trạng thái linh kiện.'));
    } finally {
      setUpdatingItemId(null);
    }
  };

  return (
    <View style={styles.jobCard}>
      <View style={styles.sectionHeaderRow}>
        <Text style={styles.sectionTitle}>Linh kiện sửa chữa</Text>
        <TouchableOpacity
          onPress={() => void loadPartRequests()}
          disabled={loading}
          accessibilityRole="button"
          accessibilityLabel="Làm mới trạng thái linh kiện"
          style={styles.refreshIconBtn}
        >
          {loading ? (
            <ActivityIndicator size="small" color={colors.primary} />
          ) : (
            <RefreshCw size={18} color={colors.primaryStrong} strokeWidth={1.75} />
          )}
        </TouchableOpacity>
      </View>

      {!!actionSuccess && (
        <View style={styles.successBanner}>
          <CheckCircle2 size={16} color={colors.tone.success.fg} strokeWidth={1.75} />
          <Text style={[styles.jobMeta, { flex: 1 }]}>{actionSuccess}</Text>
        </View>
      )}
      {!!actionError && (
        <View style={styles.errorBanner}>
          <AlertCircle size={16} color={colors.tone.danger.fg} strokeWidth={1.75} />
          <Text style={[styles.jobMeta, { flex: 1 }]}>{actionError}</Text>
        </View>
      )}

      {Object.values(returns).some((r) => r.blocksNewWork) && (
        <View style={styles.errorBanner}>
          <AlertCircle size={16} color={colors.tone.warning.fg} strokeWidth={1.75} />
          <Text style={[styles.jobMeta, { flex: 1, color: colors.tone.warning.text }]}>Bạn chưa trả đủ linh kiện nên chưa nhận được việc mới.</Text>
        </View>
      )}

      <View style={styles.ruleBanner}>
        <Text style={styles.ruleBannerTitle}>Quy tắc quản lý linh kiện FixHome</Text>
        <Text style={styles.jobMeta}>• Linh kiện dự kiến: lấy trước từ kho, chưa tính tiền khách.</Text>
        <Text style={styles.jobMeta}>• Khách chỉ trả cho linh kiện thực tế đã dùng và đã duyệt qua báo giá hoặc chi phí phát sinh.</Text>
        <Text style={styles.jobMeta}>• Linh kiện không dùng: đánh dấu hoàn trả, không tính chi phí.</Text>
      </View>

      {isAccepted && !hasActivePreRepair && (
        <View style={styles.createBox}>
          {!showCreateForm ? (
            <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} onPress={() => setShowCreateForm(true)}>
              <Plus size={16} color={colors.surface} strokeWidth={2} />
              <Text style={styles.primaryBtnText}>Tạo yêu cầu linh kiện</Text>
            </TouchableOpacity>
          ) : (
            <>
              <Text style={styles.fieldLabel}>Phương thức nhận linh kiện</Text>
              <View style={styles.chipRow}>
                <TouchableOpacity accessibilityRole="button"
                  style={[styles.chip, fulfillmentMethod === 'pickup' && styles.chipActive]}
                  onPress={() => setFulfillmentMethod('pickup')}
                >
                  <PillText style={[styles.chipText, fulfillmentMethod === 'pickup' && styles.chipTextActive]}>Tự lấy tại kho</PillText>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button"
                  style={[styles.chip, fulfillmentMethod === 'delivery' && styles.chipActive]}
                  onPress={() => setFulfillmentMethod('delivery')}
                >
                  <PillText style={[styles.chipText, fulfillmentMethod === 'delivery' && styles.chipTextActive]}>🚚 Giao hàng</PillText>
                </TouchableOpacity>
              </View>

              <Text style={styles.fieldLabel}>Lý do yêu cầu linh kiện</Text>
              <TextInput accessibilityLabel="Lý do cần linh kiện"
                style={styles.fieldInput}
                value={requestReason}
                onChangeText={setRequestReason}
                placeholder="VD: Nghi hỏng bo mạch chính"
                placeholderTextColor={colors.muted}
              />

              <Text style={styles.fieldLabel}>Tìm linh kiện FixHome</Text>
              <View style={styles.chipRow}>
                {CATEGORY_TABS.map((cat) => (
                  <TouchableOpacity accessibilityRole="button"
                    key={cat.value}
                    style={[styles.chip, activeCategory === cat.value && styles.chipActive]}
                    onPress={() => selectCategory(cat.value)}
                  >
                    <PillText style={[styles.chipText, activeCategory === cat.value && styles.chipTextActive]}>{cat.label}</PillText>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput accessibilityLabel="Tìm linh kiện"
                style={styles.fieldInput}
                value={searchQuery}
                onChangeText={onSearchChange}
                placeholder="Gõ tên linh kiện, SKU..."
                placeholderTextColor={colors.muted}
              />
              {searching && <ActivityIndicator size="small" color={colors.primary} style={{ marginVertical: 6 }} />}
              {searchResults.length > 0 && (
                <View style={styles.resultsBox}>
                  {searchResults.map((part) => (
                    <TouchableOpacity accessibilityRole="button" key={part.id} style={styles.resultItem} onPress={() => selectPartForForm(part)}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultName}>{part.name}{part.sku ? ` (${part.sku})` : ''}</Text>
                      </View>
                      <Text style={styles.resultPrice}>{formatVnd(part.sellingPrice)}</Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {!!selectedPart && (
                <View style={styles.spotlightCard}>
                  <Text style={styles.resultName}>{selectedPart.name}</Text>
                  <Text style={styles.jobMeta}>
                    {formatVnd(selectedPart.sellingPrice)} · {warrantyBadge(selectedPart.warrantyDays)}
                  </Text>
                  <View style={styles.qtyRow}>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => setSelectedQuantity((q) => Math.max(1, q - 1))}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel="Giảm số lượng"
                    >
                      <Minus size={16} color={colors.text} strokeWidth={2} />
                    </TouchableOpacity>
                    <Text style={styles.qtyText}>{selectedQuantity}</Text>
                    <TouchableOpacity
                      style={styles.qtyBtn}
                      onPress={() => setSelectedQuantity((q) => q + 1)}
                      hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                      accessibilityRole="button"
                      accessibilityLabel="Tăng số lượng"
                    >
                      <Plus size={16} color={colors.text} strokeWidth={2} />
                    </TouchableOpacity>
                  </View>
                  <TextInput accessibilityLabel="Ghi chú"
                    style={styles.fieldInput}
                    value={itemNote}
                    onChangeText={setItemNote}
                    placeholder="Ghi chú (không bắt buộc)"
                    placeholderTextColor={colors.muted}
                  />
                  <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} onPress={addItemToForm}>
                    <Plus size={16} color={colors.surface} strokeWidth={2} />
                    <Text style={styles.primaryBtnText}>Thêm vào danh sách</Text>
                  </TouchableOpacity>
                </View>
              )}

              {selectedItems.length > 0 && (
                <View style={{ marginTop: 8 }}>
                  <Text style={styles.fieldLabel}>Danh sách linh kiện dự kiến ({selectedItems.length})</Text>
                  {selectedItems.map((item) => (
                    <View key={item.partCatalogId} style={styles.selectedRow}>
                      <View style={{ flex: 1 }}>
                        <Text style={styles.resultName}>{item.partName}</Text>
                        <Text style={styles.jobMeta}>{formatVnd(item.price)} × {item.quantity}</Text>
                      </View>
                      <View style={styles.qtyRow}>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => adjustQuantity(item.partCatalogId, -1)}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                          accessibilityRole="button"
                          accessibilityLabel="Giảm số lượng"
                        >
                          <Minus size={16} color={colors.text} strokeWidth={2} />
                        </TouchableOpacity>
                        <Text style={styles.qtyText}>{item.quantity}</Text>
                        <TouchableOpacity
                          style={styles.qtyBtn}
                          onPress={() => adjustQuantity(item.partCatalogId, 1)}
                          hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
                          accessibilityRole="button"
                          accessibilityLabel="Tăng số lượng"
                        >
                          <Plus size={16} color={colors.text} strokeWidth={2} />
                        </TouchableOpacity>
                      </View>
                      <TouchableOpacity
                        onPress={() => removeItem(item.partCatalogId)}
                        style={{ marginLeft: 8 }}
                        hitSlop={{ top: 12, bottom: 12, left: 12, right: 12 }}
                        accessibilityRole="button"
                        accessibilityLabel="Xóa linh kiện"
                      >
                        <Trash2 size={18} color={colors.error} strokeWidth={1.75} />
                      </TouchableOpacity>
                    </View>
                  ))}
                </View>
              )}

              <View style={styles.formActionsRow}>
                <TouchableOpacity accessibilityRole="button" style={styles.ghostBtn} onPress={() => setShowCreateForm(false)}>
                  <Text style={styles.ghostBtnText}>Hủy bỏ</Text>
                </TouchableOpacity>
                <TouchableOpacity accessibilityRole="button"
                  style={[styles.primaryBtn, (selectedItems.length === 0 || submitting) && { opacity: 0.6 }]}
                  onPress={submitPreRepairRequest}
                  disabled={selectedItems.length === 0 || submitting}
                >
                  {submitting ? (
                    <ActivityIndicator size="small" color={colors.surface} />
                  ) : (
                    <>
                      <Send size={16} color={colors.surface} strokeWidth={1.75} />
                      <Text style={styles.primaryBtnText}>Gửi yêu cầu tới Quản lý</Text>
                    </>
                  )}
                </TouchableOpacity>
              </View>
            </>
          )}
        </View>
      )}

      {loading ? (
        <ActivityIndicator color={colors.primary} style={{ marginTop: 12 }} />
      ) : partRequests.length === 0 ? (
        !showCreateForm && (
          <View style={styles.emptyBox}>
            <Package size={28} color={colors.muted} strokeWidth={1.5} />
            <Text style={styles.emptyTitle}>Chưa có yêu cầu linh kiện nào cho đơn này.</Text>
            <Text style={styles.jobMeta}>Nếu cần linh kiện dự kiến trước khi đi hoặc phát sinh khi sửa, hãy bấm &quot;Tạo yêu cầu linh kiện&quot; ở trên.</Text>
          </View>
        )
      ) : (
        <View style={{ marginTop: 8, gap: 8 }}>
          <Text style={styles.fieldLabel}>Lịch sử yêu cầu linh kiện ({partRequests.length} đợt)</Text>
          {partRequests.map((pr) => {
            const rawAllocation = allocations[pr.id];
            const allocation = rawAllocation && rawAllocation !== 'error' ? rawAllocation : null;
            const showReceive = canReceivePickup(pr, allocation) ||
              (pr.fulfillmentMethod === 'delivery' && pr.status === 'delivering' && !pr.w3DeliveryStage);
            const shownStatus = displayPartRequestStatus(pr);
            const warehouseNote = warehouseStatusText(allocation);
            const distance = warehouseDistanceText(allocation);
            const directions = mapsUrl(allocation?.warehouseAddress);
            const smTel = telUrl(allocation?.warehouseResponsiblePhone);
            return (
              <View key={pr.id} style={styles.requestCard}>
                <View style={styles.requestHeader}>
                  <View style={[styles.statusBadge, { borderColor: statusColor(shownStatus, colors) }]}>
                    <PillText style={[styles.statusBadgeText, { color: statusColor(shownStatus, colors) }]}>{statusLabel(shownStatus)}</PillText>
                  </View>
                  <PillText style={styles.typeTag}>{pr.requestType === 'pre_repair' ? 'Trước sửa chữa' : pr.requestType === 'quotation' ? 'Theo báo giá' : 'Phát sinh khi sửa'}</PillText>
                  <Text style={styles.jobMeta}>{pr.fulfillmentMethod === 'delivery' ? 'Giao hàng' : 'Tự lấy'}</Text>
                </View>
                {!!pr.reason && <Text style={styles.jobMeta}>Lý do: {pr.reason}</Text>}
                {pr.shippingFee > 0 && <Text style={styles.jobMeta}>Phí giao hàng: {formatVnd(pr.shippingFee)}</Text>}
                {pr.fulfillmentMethod === 'delivery' && !pr.w3DeliveryStage && pr.requestType !== 'warranty' && (
                  <DeliveryFeeConsentCard request={pr} role="technician" onChanged={() => void loadPartRequests(true)} />
                )}
                {(pr.fulfillmentMethod === 'pickup' || (pr.fulfillmentMethod === 'delivery' && !pr.w3DeliveryStage && pr.requestType !== 'warranty')) && pr.status !== 'cancelled' && (allocations[pr.id] === 'error' ? (
                  <Text style={styles.jobMeta}>Chưa kiểm tra được kho được phân bổ. Không xác nhận nhận hàng cho tới khi đối chiếu được.</Text>
                ) : allocation?.mode === 'warehouse' ? (
                  <View style={styles.receiveBox} testID={`tech-warehouse-${pr.id}`}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={[styles.resultName, { flex: 1 }]}>{allocation.warehouseName || (allocation.status === 'stock_unavailable' ? 'Chưa có kho phân bổ' : 'Kho linh kiện')}</Text>
                      {!!directions && (
                        <TouchableOpacity
                          accessibilityRole="button"
                          accessibilityLabel="Chỉ đường tới kho"
                          onPress={() => openExternal(directions, 'Không thể mở bản đồ', 'Không mở được ứng dụng bản đồ trên thiết bị này.')}
                          style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primarySoft }}
                          testID={`tech-warehouse-directions-${pr.id}`}
                        >
                          <Navigation size={14} color={colors.primaryStrong} strokeWidth={1.75} />
                          <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryStrong }}>Chỉ đường</Text>
                        </TouchableOpacity>
                      )}
                    </View>
                    {!!allocation.warehouseAddress && <Text style={styles.jobMeta}>{allocation.warehouseAddress}</Text>}
                    {(!!allocation.warehouseResponsibleName || !!smTel) && (
                      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                        <Text style={[styles.jobMeta, { flex: 1 }]}>
                          Quản lý kho: {allocation.warehouseResponsibleName || 'Quản lý dịch vụ'}
                          {allocation.warehouseResponsiblePhone ? ` · ${allocation.warehouseResponsiblePhone}` : ''}
                        </Text>
                        {!!smTel && (
                          <TouchableOpacity
                            accessibilityRole="button"
                            accessibilityLabel="Gọi quản lý kho"
                            onPress={() => openExternal(smTel, 'Không thể gọi', 'Thiết bị này không thể thực hiện cuộc gọi.')}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primarySoft }}
                            testID={`tech-warehouse-call-${pr.id}`}
                          >
                            <Phone size={14} color={colors.primaryStrong} strokeWidth={1.75} />
                            <Text style={{ fontSize: 12, fontWeight: '700', color: colors.primaryStrong }}>Gọi quản lý</Text>
                          </TouchableOpacity>
                        )}
                      </View>
                    )}
                    {!!distance && <Text style={styles.jobMeta} testID={`tech-warehouse-km-${pr.id}`}>{distance}</Text>}
                    {!!warehouseNote && <Text style={[styles.jobMeta, allocation.status === 'stock_unavailable' && { color: colors.tone.warning.text }]} testID={`tech-warehouse-status-${pr.id}`}>{warehouseNote}</Text>}
                    {pr.requestType === 'pre_repair' && pr.status === 'requested' && allocation.status === 'stock_unavailable' && (
                      <TouchableOpacity accessibilityRole="button" style={styles.ghostBtn} disabled={!!stoppingId} onPress={() => void stopUnavailablePreRepair(pr)} testID={`tech-warehouse-stop-${pr.id}`}>
                        {stoppingId === pr.id ? <ActivityIndicator size="small" color={colors.primary} /> : <Text style={styles.ghostBtnText}>Dừng yêu cầu kho, tự chuẩn bị</Text>}
                      </TouchableOpacity>
                    )}
                  </View>
                ) : null)}

                {showReceive && (
                  receivingId === pr.id ? (
                    <View style={styles.receiveBox}>
                      <TextInput accessibilityLabel="Mã QR nhận hàng"
                        style={styles.fieldInput}
                        value={qrTokenInput}
                        onChangeText={setQrTokenInput}
                        placeholder="Nhập mã QR (VD: FH-PR-...)"
                        placeholderTextColor={colors.muted}
                        autoCapitalize="none"
                      />
                      <View style={styles.formActionsRow}>
                        <TouchableOpacity accessibilityRole="button" style={styles.ghostBtn} onPress={() => { setReceivingId(null); setQrTokenInput(''); }}>
                          <Text style={styles.ghostBtnText}>Hủy</Text>
                        </TouchableOpacity>
                        <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} onPress={() => confirmReceive(pr.id, qrTokenInput)}>
                          <Text style={styles.primaryBtnText}>Xác nhận đã nhận</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  ) : (
                    <View style={styles.formActionsRow}>
                      <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} onPress={() => openScanner(pr.id)}>
                        <QrCode size={16} color={colors.surface} strokeWidth={1.75} />
                        <Text style={styles.primaryBtnText}>Quét mã QR nhận hàng</Text>
                      </TouchableOpacity>
                      <TouchableOpacity accessibilityRole="button" style={styles.ghostBtn} onPress={() => setReceivingId(pr.id)}>
                        <Text style={styles.ghostBtnText}>Nhập mã thủ công</Text>
                      </TouchableOpacity>
                    </View>
                  )
                )}

                {!!pr.receivedAt && (
                  <Text style={[styles.jobMeta, { color: colors.tone.success.text }]}>
                    Đã nhận lúc: {vnDateTimeString(pr.receivedAt, VN_DATETIME)}
                  </Text>
                )}

                {pr.items.map((item) => (
                  <View key={item.id} style={styles.itemRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={styles.resultName}>{item.partNameSnapshot}</Text>
                      <Text style={styles.jobMeta}>
                        {warrantyBadge(item.partCatalogId ? partsMap[item.partCatalogId]?.warrantyDays : null)} · SL {item.quantity} ·{' '}
                        {formatVnd(item.unitPriceSnapshot)}
                      </Text>
                      {!!item.note && <Text style={styles.jobMeta}>{item.note}</Text>}
                    </View>
                    {isUnderRepair && pr.status === 'received' && item.partSource === 'fixhome' && returns[item.id] ? (
                      <TouchableOpacity
                        accessibilityRole="button"
                        accessibilityState={{ expanded: usageEditId === item.id }}
                        style={styles.ghostBtn}
                        disabled={savingUsage}
                        onPress={() => {
                          const record = returns[item.id];
                          setUsageQty(record.usedQty);
                          setUsageEditId(usageEditId === item.id ? null : item.id);
                          setActionError(null);
                          setActionSuccess(null);
                        }}
                      >
                        <Text style={styles.ghostBtnText}>{usageEditId === item.id ? 'Đóng nhập số lượng' : 'Ghi số lượng thực dùng'}</Text>
                      </TouchableOpacity>
                    ) : isUnderRepair && pr.status === 'received' ? (
                      <View style={styles.usageBtnRow}>
                        <TouchableOpacity accessibilityRole="button"
                          style={[styles.usageBtn, item.usageStatus === 'used' && styles.usageBtnActiveGreen]}
                          disabled={updatingItemId === item.id}
                          onPress={() => handleUpdateUsage(pr.id, item.id, 'used')}
                        >
                          <Text style={[styles.usageBtnText, item.usageStatus === 'used' && { color: colors.surface }]}>Đã dùng</Text>
                        </TouchableOpacity>
                        <TouchableOpacity accessibilityRole="button"
                          style={[styles.usageBtn, item.usageStatus === 'returned' && styles.usageBtnActiveAmber]}
                          disabled={updatingItemId === item.id}
                          onPress={() => handleUpdateUsage(pr.id, item.id, 'returned')}
                        >
                          <Text style={[styles.usageBtnText, item.usageStatus === 'returned' && { color: colors.surface }]}>Hoàn trả</Text>
                        </TouchableOpacity>
                      </View>
                    ) : (
                      <PillText style={styles.usageStatusText}>
                        {item.usageStatus === 'used' ? 'Đã dùng' : item.usageStatus === 'returned' ? 'Hoàn trả' : 'Chưa ghi nhận'}
                      </PillText>
                    )}
                  </View>
                ))}
                {pr.items.map((item) => {
                  const record = returns[item.id];
                  if (!record) return null;
                  const pending = pendingDeclaredQty(record);
                  // Older Backends send no status: fall back to the quantities.
                  const statusNote = record.returnStatus ? partReturnStatusText(record.returnStatus)
                    : pending > 0 ? partReturnStatusText('declared') : record.outstandingQty === 0 ? partReturnStatusText('received') : null;
                  const max = canDeclareMoreQty(record);
                  const open = declareItemId === item.id;
                  return (
                    <View key={`ret-${item.id}`} style={styles.returnBox} testID={`part-return-${item.id}`}>
                      <Text style={styles.resultName}>{`Hoàn trả: ${item.partNameSnapshot}`}</Text>
                      <Text style={styles.jobMeta}>{`Cấp ${record.issuedQty} · Dùng ${record.usedQty} · Cần trả ${record.outstandingQty}`}</Text>
                      {statusNote ? (
                        <Text style={[styles.jobMeta, { color: colors.tone[statusNote.tone].text }]}>{statusNote.text}</Text>
                      ) : null}
                      {usageEditId === item.id ? (() => {
                        const { min, max } = usedQtyRange(record);
                        return (
                          <View style={{ gap: 8 }} testID={`part-usage-editor-${item.id}`}>
                            <View style={styles.usageBtnRow}>
                              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Giảm số lượng đã dùng" style={styles.usageBtn} disabled={usageQty <= min} onPress={() => setUsageQty((q) => Math.max(min, q - 1))}>
                                <Minus size={16} color={colors.text} strokeWidth={1.75} />
                              </TouchableOpacity>
                              <Text style={styles.resultName} accessibilityLabel={`Số lượng đã dùng ${usageQty}`}>{usageQty}</Text>
                              <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tăng số lượng đã dùng" style={styles.usageBtn} disabled={usageQty >= max} onPress={() => setUsageQty((q) => Math.min(max, q + 1))}>
                                <Plus size={16} color={colors.text} strokeWidth={1.75} />
                              </TouchableOpacity>
                            </View>
                            <Text style={styles.jobMeta}>{`Đã nhận ${record.issuedQty} · Cần trả ${record.issuedQty - usageQty}. Hóa đơn mới chỉ tính số lượng đã dùng; số còn lại cần khai trả và chờ quản lý xác nhận.`}</Text>
                            <TouchableOpacity
                              accessibilityRole="button"
                              style={styles.primaryBtn}
                              disabled={savingUsage || (record.usageRecorded === true && usageQty === record.usedQty)}
                              onPress={() => void submitUsedQty(pr.id, record)}
                            >
                              {savingUsage ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.primaryBtnText}>Lưu số lượng</Text>}
                            </TouchableOpacity>
                          </View>
                        );
                      })() : null}
                      {max > 0 && !open ? (
                        <TouchableOpacity
                          accessibilityRole="button"
                          style={styles.ghostBtn}
                          disabled={declaring}
                          onPress={() => { setDeclareQty(1); setDeclareItemId(item.id); setActionError(null); setActionSuccess(null); }}
                        >
                          <Text style={styles.ghostBtnText}>Khai trả</Text>
                        </TouchableOpacity>
                      ) : null}
                      {open ? (
                        <View style={{ gap: 8 }}>
                          <View style={styles.usageBtnRow}>
                            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Giảm số lượng trả" style={styles.usageBtn} onPress={() => setDeclareQty((q) => Math.max(1, q - 1))}>
                              <Minus size={16} color={colors.text} strokeWidth={1.75} />
                            </TouchableOpacity>
                            <Text style={styles.resultName} accessibilityLabel={`Số lượng trả ${declareQty}`}>{declareQty}</Text>
                            <TouchableOpacity accessibilityRole="button" accessibilityLabel="Tăng số lượng trả" style={styles.usageBtn} onPress={() => setDeclareQty((q) => Math.min(max, q + 1))}>
                              <Plus size={16} color={colors.text} strokeWidth={1.75} />
                            </TouchableOpacity>
                          </View>
                          <Text style={styles.jobMeta}>Quản lý dịch vụ sẽ nhận linh kiện và xác nhận số lượng thực tế. Khai trả chưa phải là đã trả xong.</Text>
                          <View style={styles.usageBtnRow}>
                            <TouchableOpacity accessibilityRole="button" style={styles.primaryBtn} disabled={declaring} onPress={() => void submitDeclare(pr.id, record)}>
                              {declaring ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.primaryBtnText}>Gửi khai trả</Text>}
                            </TouchableOpacity>
                            <TouchableOpacity accessibilityRole="button" style={styles.ghostBtn} disabled={declaring} onPress={() => setDeclareItemId(null)}>
                              <Text style={styles.ghostBtnText}>Huỷ</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ) : null}
                    </View>
                  );
                })}
              </View>
            );
          })}
        </View>
      )}

      <Modal visible={!!scanningFor} animationType="slide" onRequestClose={() => setScanningFor(null)}>
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          {cameraPermission?.granted && (
            <CameraView
              style={{ flex: 1 }}
              facing="back"
              barcodeScannerSettings={{ barcodeTypes: ['qr'] }}
              onBarcodeScanned={scanningFor ? onBarcodeScanned : undefined}
            />
          )}
          <TouchableOpacity
            style={styles.scanCloseBtn}
            onPress={() => setScanningFor(null)}
            accessibilityRole="button"
            accessibilityLabel="Đóng quét mã"
          >
            <X size={28} color="#FFFFFF" strokeWidth={1.75} />
          </TouchableOpacity>
          <View style={styles.scanHintBox}>
            <Text style={styles.scanHintText}>Đưa camera vào mã QR trên màn hình/phiếu của Quản lý kho</Text>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  jobCard: { backgroundColor: colors.surface, borderRadius: 14, padding: 16, marginBottom: 16, borderWidth: 1, borderColor: colors.border },
  sectionHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 },
  sectionTitle: { fontSize: 16, lineHeight: 24, fontWeight: '600', color: colors.text },
  refreshIconBtn: { padding: 6, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  jobMeta: { fontSize: 14, color: colors.textSecondary, lineHeight: 20 },
  successBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.tone.success.bg, borderRadius: 14, padding: 12, marginBottom: 8 },
  errorBanner: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: colors.tone.danger.bg, borderRadius: 14, padding: 12, marginBottom: 8 },
  ruleBanner: { backgroundColor: colors.primarySoft, borderRadius: 14, padding: 12, marginBottom: 8, gap: 2 },
  ruleBannerTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong, marginBottom: 2 },
  createBox: { marginBottom: 8, gap: 8 },
  fieldLabel: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.text, marginTop: 6, marginBottom: 4 },
  fieldInput: { minHeight: 48, borderWidth: 1, borderColor: colors.textSecondary, borderRadius: 14, paddingHorizontal: 16, color: colors.text, fontSize: 16, backgroundColor: colors.surface },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: colors.border },
  chipActive: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  chipText: { fontSize: 14, lineHeight: 20, color: colors.text },
  chipTextActive: { color: colors.surface, fontWeight: '700' },
  resultsBox: { borderWidth: 1, borderColor: colors.border, borderRadius: 8, maxHeight: 220, overflow: 'hidden' },
  resultItem: { flexDirection: 'row', alignItems: 'center', minHeight: 48, padding: 12, borderBottomWidth: 1, borderBottomColor: colors.border, gap: 8 },
  resultName: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  resultPrice: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  spotlightCard: { borderWidth: 2, borderColor: colors.primaryStrong, backgroundColor: colors.primarySoft, borderRadius: 14, padding: 12, gap: 6 },
  qtyRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  qtyBtn: { width: 44, height: 44, borderRadius: 10, backgroundColor: colors.border, justifyContent: 'center', alignItems: 'center' },
  qtyText: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text, minWidth: 24, textAlign: 'center' },
  selectedRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border },
  formActionsRow: { flexDirection: 'row', gap: 8, marginTop: 8, flexWrap: 'wrap' },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, backgroundColor: colors.primaryStrong, minHeight: 48, paddingHorizontal: 16, borderRadius: 14 },
  primaryBtnText: { color: colors.surface, fontWeight: '700', fontSize: 14, lineHeight: 20 },
  ghostBtn: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 14, backgroundColor: colors.border },
  ghostBtnText: { color: colors.text, fontWeight: '700', fontSize: 14, lineHeight: 20 },
  emptyBox: { alignItems: 'center', paddingVertical: 16, gap: 4, borderWidth: 1, borderColor: colors.border, borderStyle: 'dashed', borderRadius: 12 },
  emptyTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text, textAlign: 'center' },
  requestCard: { borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 12, gap: 6 },
  requestHeader: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  statusBadge: { borderWidth: 1, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 2 },
  statusBadgeText: { fontSize: 12, lineHeight: 16, fontWeight: '700' },
  typeTag: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, fontWeight: '600' },
  receiveBox: { backgroundColor: colors.background, borderRadius: 14, padding: 12, gap: 8 },
  itemRow: { flexDirection: 'row', alignItems: 'center', paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border, gap: 8 },
  usageBtnRow: { flexDirection: 'row', gap: 6, alignItems: 'center' },
  returnBox: { paddingTop: 8, borderTopWidth: 1, borderTopColor: colors.border, gap: 6 },
  usageBtn: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  usageBtnActiveGreen: { backgroundColor: colors.tone.success.text, borderColor: colors.tone.success.text },
  usageBtnActiveAmber: { backgroundColor: colors.tone.warning.text, borderColor: colors.tone.warning.text },
  usageBtnText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.text },
  usageStatusText: { fontSize: 12, lineHeight: 16, fontWeight: '700', color: colors.textSecondary },
  scanCloseBtn: { position: 'absolute', top: 50, right: 12, zIndex: 10, width: 44, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: 'rgba(0,0,0,0.5)', borderRadius: 20 },
  scanHintBox: { position: 'absolute', bottom: 60, left: 20, right: 20, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 10, padding: 12 },
  scanHintText: { color: '#fff', fontSize: 13, textAlign: 'center' },
});
