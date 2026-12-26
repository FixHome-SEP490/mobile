import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from '@react-navigation/native';
import { supportCasesApi, type MySupportCase, type SupportCaseType } from '../../api/support-cases.api';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import { useAppTheme } from '../../constants/theme';
import { extractApiErrorMessage, isDefinitiveRefusal } from '../../utils/input-validation';
import {
  allowedCustomerComplaintTypes,
  canMarkComplaintUrgent,
  complaintTypeLabel,
  formatSupportCaseDateTime,
  isOpenSupportCase,
  supportCaseStatusLabels,
  validateSupportCaseReason,
} from './customer-support-cases';
import PillText from '../../components/PillText';

interface Props {
  orderId: string;
  orderStatus: string;
  completedAt?: string | null;
}

const PAGE_LIMIT = 20;

export default function CustomerSupportCasesSection({
  orderId,
  orderStatus,
  completedAt,
}: Props) {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const requestGeneration = useRef(0);

  const [cases, setCases] = useState<MySupportCase[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [formOpen, setFormOpen] = useState(false);
  const [caseType, setCaseType] = useState<SupportCaseType | null>(null);
  const [reason, setReason] = useState('');
  const [urgent, setUrgent] = useState(false);
  const [formBusy, setFormBusy] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [needsVerify, setNeedsVerify] = useState(false);

  const [detailOpen, setDetailOpen] = useState(false);
  const [detail, setDetail] = useState<MySupportCase | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const allowedTypes = useMemo(
    () => allowedCustomerComplaintTypes(orderStatus, completedAt),
    [orderStatus, completedAt],
  );
  const canCreate = allowedTypes.length > 0;
  const canUrgent = canMarkComplaintUrgent(orderStatus);
  const listBusy = loading || refreshing;

  /** True only when this read finished and its list is on screen (a newer read or an error gives false). */
  const loadCases = useCallback(async (refresh = false): Promise<boolean> => {
    const generation = ++requestGeneration.current;
    if (refresh) setRefreshing(true);
    else setLoading(true);
    setLoadError(null);
    try {
      const result = await supportCasesApi.listMine({
        page: 1,
        limit: PAGE_LIMIT,
        serviceOrderId: orderId,
      });
      if (generation !== requestGeneration.current) return false;
      setCases(result.data);
      setTotal(result.total);
      return true;
    } catch (error) {
      if (generation !== requestGeneration.current) return false;
      setLoadError(extractApiErrorMessage(
        error,
        'Không thể tải danh sách khiếu nại. Vui lòng thử lại.',
      ));
      return false;
    } finally {
      if (generation === requestGeneration.current) {
        if (refresh) setRefreshing(false);
        else setLoading(false);
      }
    }
  }, [orderId]);

  useFocusEffect(useCallback(() => {
    void loadCases();
    return () => {
      requestGeneration.current += 1;
    };
  }, [loadCases]));

  const openForm = () => {
    if (!canCreate) return;
    setCaseType(allowedTypes[0] ?? null);
    setReason('');
    setUrgent(false);
    setFormError(null);
    setNeedsVerify(false);
    setNotice(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    if (formBusy) return;
    setFormOpen(false);
  };

  const submit = async () => {
    if (formBusy || needsVerify || listBusy) return;
    if (!caseType || !allowedTypes.includes(caseType)) {
      setFormError('Vui lòng chọn loại vấn đề phù hợp với trạng thái đơn.');
      return;
    }
    const reasonError = validateSupportCaseReason(reason);
    if (reasonError) {
      setFormError(reasonError);
      return;
    }
    setFormBusy(true);
    setFormError(null);
    try {
      await supportCasesApi.createCase({
        caseType,
        reason: reason.trim(),
        serviceOrderId: orderId,
        ...(urgent && canUrgent ? { isUrgent: true } : {}),
      });
      setFormOpen(false);
      setReason('');
      setUrgent(false);
      setNotice('Đã gửi khiếu nại. Quản lý dịch vụ sẽ phản hồi cho bạn sớm nhất.');
      await loadCases(true);
    } catch (error) {
      // Bug 414: a clear refusal from the server saved nothing, so keep the form editable with its reason;
      // only an unknown outcome (no answer, timeout, server fault) asks to check the list before sending again.
      if (isDefinitiveRefusal(error)) {
        setFormError(extractApiErrorMessage(error, 'Chưa gửi được khiếu nại. Hãy kiểm tra nội dung rồi thử lại.'));
      } else {
        setNeedsVerify(true);
        setFormError('Chưa xác nhận được kết quả. Hãy kiểm tra danh sách khiếu nại trước khi gửi lại.');
      }
    } finally {
      setFormBusy(false);
    }
  };

  const reconcileCreate = async () => {
    if (formBusy) return;
    setFormBusy(true);
    try {
      // The send stays locked until the list really reloaded; a failed or overtaken read keeps the check.
      if (await loadCases(true)) {
        setNeedsVerify(false);
        setFormError('Đã tải lại danh sách. Hãy kiểm tra bên dưới trước khi quyết định gửi lại.');
      } else {
        setFormError('Chưa tải lại được danh sách. Hãy thử kiểm tra lại.');
      }
    } finally {
      setFormBusy(false);
    }
  };

  const openDetail = async (item: MySupportCase) => {
    setDetailOpen(true);
    setDetail(item);
    setDetailError(null);
    setDetailLoading(true);
    try {
      const fresh = await supportCasesApi.getMine(item.id);
      setDetail(fresh);
      setCases((current) => current.map((row) => row.id === fresh.id ? fresh : row));
    } catch (error) {
      setDetailError(extractApiErrorMessage(
        error,
        'Không thể tải chi tiết khiếu nại. Vui lòng thử lại.',
      ));
    } finally {
      setDetailLoading(false);
    }
  };

  const statusColor = (status: MySupportCase['status']) => {
    if (status === 'resolved') return colors.success;
    if (status === 'rejected') return colors.textSecondary;
    if (status === 'in_review') return colors.primary;
    return colors.warning;
  };

  const statusPillBackground = (status: MySupportCase['status']) => {
    if (status === 'resolved') return colors.tone?.success?.bg ?? '#E7F6F0';
    if (status === 'rejected') return colors.background;
    if (status === 'in_review') return colors.primarySoft;
    return colors.tone?.warning?.bg ?? '#FEF6E0';
  };

  const detailProgressStep = (status: MySupportCase['status']) => {
    if (status === 'resolved' || status === 'rejected') return 2;
    if (status === 'in_review') return 1;
    return 0;
  };

  return (
    <>
      <View style={styles.card}>
        <View style={styles.headerRow}>
          <View style={styles.headerCopy}>
            <Text style={styles.sectionTitle} accessibilityRole="header">Hỗ trợ & khiếu nại</Text>
            <Text style={styles.helper}>
              Nếu có vấn đề với kỹ thuật viên hoặc đơn sửa chữa, bạn có thể gửi khiếu nại tại đây.
            </Text>
          </View>
          <Ionicons name="help-buoy-outline" size={24} color={colors.primary} />
        </View>

        {!!notice && (
          <View style={styles.notice}>
            <Ionicons name="checkmark-circle-outline" size={18} color={colors.success} />
            <Text style={styles.noticeText}>{notice}</Text>
          </View>
        )}

        {loading ? (
          <View accessibilityRole="progressbar" accessibilityLabel="Đang tải khiếu nại">
            <CustomerSkeleton variant="booking" rows={3} />
          </View>
        ) : loadError ? (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{loadError}</Text>
            <TouchableOpacity
              onPress={() => void loadCases(true)}
              disabled={refreshing}
              accessibilityRole="button"
              accessibilityLabel="Tải lại danh sách khiếu nại"
              accessibilityState={{ disabled: refreshing, busy: refreshing }}
              style={styles.retryButton}
            >
              <Text style={styles.linkText}>{refreshing ? 'Đang tải...' : 'Tải lại'}</Text>
            </TouchableOpacity>
          </View>
        ) : cases.length === 0 ? (
          <Text style={styles.helper}>Bạn chưa gửi khiếu nại nào cho đơn này.</Text>
        ) : (
          <View style={styles.caseList}>
            {cases.map((item) => (
              <TouchableOpacity
                key={item.id}
                style={styles.caseRow}
                onPress={() => void openDetail(item)}
                accessibilityRole="button"
                accessibilityLabel={`Xem chi tiết khiếu nại ${complaintTypeLabel(item.caseType)}`}
                activeOpacity={0.8}
              >
                <View style={styles.caseIcon}>
                  <Ionicons
                    name={item.isUrgent && isOpenSupportCase(item) ? 'alert-circle-outline' : 'chatbox-ellipses-outline'}
                    size={19}
                    color={item.isUrgent && isOpenSupportCase(item) ? colors.error : colors.primary}
                  />
                </View>
                <View style={styles.caseCopy}>
                  <Text style={styles.caseTitle}>{complaintTypeLabel(item.caseType)}</Text>
                  <Text style={styles.caseReason} numberOfLines={2}>{item.reason}</Text>
                  <Text style={styles.caseMeta}>
                    {formatSupportCaseDateTime(item.createdAt)}
                    {item.isUrgent && isOpenSupportCase(item) ? ' · Cần hỗ trợ ngay' : ''}
                  </Text>
                </View>
                <View style={styles.caseTrailing}>
                  <View style={[styles.statusPill, { backgroundColor: statusPillBackground(item.status) }]}>
                    <PillText style={[styles.statusText, { color: statusColor(item.status) }]}>
                      {supportCaseStatusLabels[item.status]}
                    </PillText>
                  </View>
                  <Ionicons name="chevron-forward" size={18} color={colors.muted} />
                </View>
              </TouchableOpacity>
            ))}
            {total > cases.length && (
              <Text style={styles.helper}>Đang hiển thị {cases.length}/{total} khiếu nại gần nhất.</Text>
            )}
          </View>
        )}

        <View style={styles.footer}>
          <Text style={[styles.helper, { flex: 1 }]}>
            {canCreate
              ? 'Loại khiếu nại được giới hạn theo trạng thái hiện tại của đơn.'
              : String(orderStatus).toUpperCase() === 'COMPLETED'
                ? 'Đơn này không còn nhận khiếu nại thông thường. Nếu còn hạn bảo hành, hãy dùng mục Bảo hành.'
                : 'Trạng thái hiện tại chưa hỗ trợ gửi khiếu nại.'}
          </Text>
          <TouchableOpacity
            style={[styles.createButton, !canCreate && styles.disabled]}
            onPress={openForm}
            disabled={!canCreate}
            accessibilityRole="button"
            accessibilityLabel="Gửi khiếu nại"
            accessibilityState={{ disabled: !canCreate }}
          >
            <Ionicons name="add-circle-outline" size={18} color="#FFFFFF" />
            <Text style={styles.createButtonText}>Gửi khiếu nại</Text>
          </TouchableOpacity>
        </View>
      </View>

      <Modal visible={formOpen} transparent animationType="slide" onRequestClose={closeForm}>
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.headerCopy}>
                <Text style={styles.modalTitle} accessibilityRole="header">Gửi khiếu nại</Text>
                <Text style={styles.helper}>Chọn vấn đề đúng với đơn hiện tại để quản lý dịch vụ xử lý.</Text>
              </View>
              <TouchableOpacity
                onPress={closeForm}
                disabled={formBusy}
                accessibilityRole="button"
                accessibilityLabel="Đóng biểu mẫu khiếu nại"
                accessibilityState={{ disabled: formBusy }}
                style={styles.modalCloseButton}
              >
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.formScroll} contentContainerStyle={styles.formScrollContent} keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={styles.fieldLabel}>Loại vấn đề</Text>
            <View style={styles.typeList}>
              {allowedTypes.map((type) => {
                const selected = type === caseType;
                return (
                  <TouchableOpacity
                    key={type}
                    style={[
                      styles.typeChoice,
                      selected && { borderColor: colors.primary, backgroundColor: colors.primarySoft },
                    ]}
                    onPress={() => setCaseType(type)}
                    disabled={formBusy}
                    accessibilityRole="radio"
                    accessibilityLabel={complaintTypeLabel(type)}
                    accessibilityState={{ checked: selected, disabled: formBusy }}
                  >
                    <Ionicons
                      name={selected ? 'radio-button-on' : 'radio-button-off'}
                      size={19}
                      color={selected ? colors.primary : colors.textSecondary}
                    />
                    <Text style={styles.typeChoiceText}>{complaintTypeLabel(type)}</Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            <Text style={styles.fieldLabel}>Mô tả vấn đề</Text>
            <TextInput
              value={reason}
              onChangeText={setReason}
              editable={!formBusy}
              multiline
              maxLength={2000}
              placeholder="Mô tả rõ điều đã xảy ra để quản lý dịch vụ xử lý nhanh hơn"
              placeholderTextColor={colors.muted}
              style={styles.textArea}
              textAlignVertical="top"
              accessibilityLabel="Mô tả khiếu nại"
            />
            <Text style={styles.helper}>Tối thiểu 10 ký tự.</Text>

            {canUrgent && (
              <View style={styles.urgentRow}>
                <View style={styles.headerCopy}>
                  <Text style={styles.urgentTitle}>Cần hỗ trợ ngay</Text>
                  <Text style={styles.helper}>Dùng khi đơn đang được thực hiện và cần quản lý dịch vụ can thiệp sớm.</Text>
                </View>
                <Switch value={urgent} onValueChange={setUrgent} disabled={formBusy} />
              </View>
            )}

            {!!formError && <Text style={styles.errorText}>{formError}</Text>}
            </ScrollView>

            <View style={styles.modalActions}>
              <TouchableOpacity style={styles.secondaryButton} onPress={closeForm} disabled={formBusy} accessibilityRole="button" accessibilityLabel="Đóng biểu mẫu khiếu nại" accessibilityState={{ disabled: formBusy }}>
                <Text style={styles.secondaryButtonText}>Đóng</Text>
              </TouchableOpacity>
              {needsVerify ? (
                <TouchableOpacity style={styles.primaryButton} onPress={() => void reconcileCreate()} disabled={formBusy} accessibilityRole="button" accessibilityLabel="Kiểm tra danh sách khiếu nại trước khi gửi lại" accessibilityState={{ disabled: formBusy, busy: formBusy }}>
                  {formBusy
                    ? <ActivityIndicator size="small" color="#FFFFFF" />
                    : <Text style={styles.primaryButtonText}>Kiểm tra danh sách</Text>}
                </TouchableOpacity>
              ) : (
                <TouchableOpacity style={styles.primaryButton} onPress={() => void submit()} disabled={formBusy || listBusy} accessibilityRole="button" accessibilityLabel="Xác nhận gửi khiếu nại" accessibilityState={{ disabled: formBusy || listBusy, busy: formBusy || listBusy }}>
                  {formBusy || listBusy
                    ? <ActivityIndicator size="small" color="#FFFFFF" />
                    : <Text style={styles.primaryButtonText}>Gửi khiếu nại</Text>}
                </TouchableOpacity>
              )}
            </View>
          </View>
        </View>
      </Modal>

      <Modal
        visible={detailOpen}
        transparent
        animationType="slide"
        onRequestClose={() => { if (!detailLoading) setDetailOpen(false); }}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalCard}>
            <View style={styles.modalHeader}>
              <View style={styles.headerCopy}>
                <Text style={styles.modalTitle} accessibilityRole="header">Chi tiết khiếu nại</Text>
                {!!detail && <Text style={styles.helper}>{complaintTypeLabel(detail.caseType)}</Text>}
              </View>
              <TouchableOpacity
                onPress={() => setDetailOpen(false)}
                disabled={detailLoading}
                accessibilityRole="button"
                accessibilityLabel="Đóng chi tiết khiếu nại"
                accessibilityState={{ disabled: detailLoading }}
                style={styles.modalCloseButton}
              >
                <Ionicons name="close" size={24} color={colors.text} />
              </TouchableOpacity>
            </View>

            <ScrollView style={styles.detailScroll} contentContainerStyle={styles.detailScrollContent} showsVerticalScrollIndicator={false}>
            {detailLoading && !detail ? (
              <View style={styles.inlineLoading}>
                <ActivityIndicator size="small" color={colors.primary} />
                <Text style={styles.helper}>Đang tải chi tiết...</Text>
              </View>
            ) : detail ? (
              <View style={styles.detailBody}>
                <View style={styles.detailTopRow}>
                  <View style={[styles.statusPill, { backgroundColor: statusPillBackground(detail.status) }]}>
                    <PillText style={[styles.statusText, { color: statusColor(detail.status) }]}>
                      {supportCaseStatusLabels[detail.status]}
                    </PillText>
                  </View>
                  {detail.isUrgent && isOpenSupportCase(detail) && (
                    <PillText style={styles.urgentBadge}>Cần hỗ trợ ngay</PillText>
                  )}
                </View>

                <View testID="support-case-progress" style={styles.progressRow}>
                  {['Đã tiếp nhận', 'Đang xem xét', detail.status === 'rejected' ? 'Đã từ chối' : 'Kết quả xử lý'].map((label, index) => {
                    const done = index <= detailProgressStep(detail.status);
                    return (
                      <View key={label} style={styles.progressStep}>
                        <View style={[styles.progressDot, done && { backgroundColor: colors.primary, borderColor: colors.primary }]}>
                          {done && <Ionicons name="checkmark" size={12} color="#FFFFFF" />}
                        </View>
                        <Text style={[styles.progressLabel, done && { color: colors.text, fontWeight: '700' }]}>
                          {label}
                        </Text>
                      </View>
                    );
                  })}
                </View>

                <Text style={styles.detailLabel}>Nội dung bạn thấy</Text>
                <Text style={styles.detailText}>{detail.reason}</Text>

                {!!detail.description && (
                  <>
                    <Text style={styles.detailLabel}>Mô tả thêm</Text>
                    <Text style={styles.detailText}>{detail.description}</Text>
                  </>
                )}

                {!!detail.respondBy && isOpenSupportCase(detail) && (
                  <View style={styles.infoBox}>
                    <Ionicons name="time-outline" size={18} color={colors.primary} />
                    <Text style={styles.infoText}>
                      Quản lý dịch vụ dự kiến phản hồi trước {formatSupportCaseDateTime(detail.respondBy)}.
                    </Text>
                  </View>
                )}

                {!!detail.resolutionReason && (
                  <View style={styles.resolutionBox}>
                    <Text style={styles.detailLabel}>Kết quả xử lý</Text>
                    <Text style={styles.detailText}>{detail.resolutionReason}</Text>
                  </View>
                )}

                <Text style={styles.helper}>Gửi lúc {formatSupportCaseDateTime(detail.createdAt)}</Text>
                {!!detail.resolvedAt && (
                  <Text style={styles.helper}>Kết thúc lúc {formatSupportCaseDateTime(detail.resolvedAt)}</Text>
                )}

                {!!detailError && <Text style={styles.errorText}>{detailError}</Text>}
              </View>
            ) : (
              <Text style={styles.errorText}>{detailError || 'Không thể tải chi tiết khiếu nại.'}</Text>
            )}
            </ScrollView>

            <View style={styles.modalActions}>
              {!!detailError && !!detail && (
                <TouchableOpacity onPress={() => void openDetail(detail)} style={styles.secondaryButton} disabled={detailLoading} accessibilityRole="button" accessibilityLabel="Tải lại chi tiết khiếu nại" accessibilityState={{ disabled: detailLoading, busy: detailLoading }}>
                  <Text style={styles.secondaryButtonText}>Tải lại</Text>
                </TouchableOpacity>
              )}
              <TouchableOpacity style={styles.primaryButton} onPress={() => setDetailOpen(false)} disabled={detailLoading} accessibilityRole="button" accessibilityLabel="Đóng chi tiết khiếu nại" accessibilityState={{ disabled: detailLoading }}>
                <Text style={styles.primaryButtonText}>Đóng</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const getStyles = (colors: any) => StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderRadius: 16,
    padding: 16,
    gap: 12,
  },
  headerRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 12 },
  retryButton: { minHeight: 44, minWidth: 100, paddingHorizontal: 16, justifyContent: 'center', alignItems: 'center', alignSelf: 'flex-start' },
  headerCopy: { flex: 1 },
  sectionTitle: { fontSize: 18, lineHeight: 26, fontWeight: '700', color: colors.text, marginBottom: 4 },
  helper: { fontSize: 12, lineHeight: 19, color: colors.textSecondary },
  notice: {
    flexDirection: 'row',
    gap: 8,
    padding: 12,
    borderRadius: 10,
    backgroundColor: colors.background,
    borderWidth: 1,
    borderColor: colors.border,
  },
  noticeText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.text },
  inlineLoading: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6 },
  errorBox: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 10,
    padding: 12,
    gap: 6,
  },
  errorText: { fontSize: 12, lineHeight: 19, color: colors.error },
  linkText: { fontSize: 13, lineHeight: 19, fontWeight: '700', color: colors.primary },
  caseList: { gap: 8 },
  caseRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    minHeight: 68,
    padding: 12,
  },
  caseIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.background,
  },
  caseCopy: { flex: 1, minWidth: 0 },
  caseTitle: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text },
  caseReason: { fontSize: 12, lineHeight: 19, color: colors.text, marginTop: 4 },
  caseMeta: { fontSize: 12, lineHeight: 18, color: colors.textSecondary, marginTop: 4 },
  caseTrailing: { alignItems: 'flex-end', gap: 4, maxWidth: 112, flexShrink: 1 },
  statusPill: { paddingHorizontal: 8, paddingVertical: 4, borderRadius: 8 },
  statusText: { fontSize: 12, lineHeight: 18, fontWeight: '700', textAlign: 'right' },
  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 8,
    borderTopWidth: 1,
    borderTopColor: colors.divider,
    paddingTop: 12,
  },
  createButton: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: 11,
    backgroundColor: colors.primary,
  },
  createButtonText: { fontSize: 12, fontWeight: '800', color: '#FFFFFF' },
  disabled: { opacity: 0.45 },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15,23,42,0.45)',
  },
  modalCard: {
    maxHeight: '90%',
    backgroundColor: colors.surface,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 40,
  },
  modalCloseButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  formScroll: { flexShrink: 1 },
  formScrollContent: { paddingBottom: 8 },
  detailScroll: { flexShrink: 1 },
  detailScrollContent: { paddingBottom: 8 },
  modalHeader: { flexDirection: 'row', alignItems: 'flex-start', gap: 12, marginBottom: 16 },
  modalTitle: { fontSize: 18, lineHeight: 26, fontWeight: '700', color: colors.text, marginBottom: 4 },
  fieldLabel: { fontSize: 13, fontWeight: '800', color: colors.text, marginBottom: 8, marginTop: 4 },
  typeList: { gap: 8, marginBottom: 12 },
  typeChoice: {
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 11,
    paddingHorizontal: 12,
  },
  typeChoiceText: { flex: 1, fontSize: 13, color: colors.text },
  textArea: {
    minHeight: 108,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 12,
    backgroundColor: colors.background,
    color: colors.text,
    padding: 12,
    fontSize: 14,
  },
  urgentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    marginTop: 12,
    padding: 12,
    borderRadius: 12,
    backgroundColor: colors.background,
  },
  urgentTitle: { fontSize: 13, fontWeight: '800', color: colors.text, marginBottom: 2 },
  modalActions: { flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8, marginTop: 16 },
  secondaryButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  secondaryButtonText: { fontSize: 13, fontWeight: '700', color: colors.text },
  primaryButton: {
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
    borderRadius: 11,
    backgroundColor: colors.primary,
  },
  primaryButtonText: { fontSize: 13, fontWeight: '800', color: '#FFFFFF' },
  detailBody: { gap: 8 },
  detailTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 },
  progressRow: { flexDirection: 'row', gap: 6 },
  progressStep: { flex: 1, alignItems: 'center', gap: 4 },
  progressDot: {
    width: 22,
    height: 22,
    borderRadius: 11,
    borderWidth: 1,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surface,
  },
  progressLabel: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, textAlign: 'center' },
  urgentBadge: {
    fontSize: 12,
    lineHeight: 18,
    fontWeight: '700',
    color: colors.error,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 8,
    paddingHorizontal: 8,
    paddingVertical: 4,
  },
  detailLabel: { fontSize: 12, lineHeight: 18, fontWeight: '700', color: colors.textSecondary },
  detailText: { fontSize: 14, lineHeight: 21, color: colors.text },
  infoBox: {
    flexDirection: 'row',
    gap: 8,
    borderRadius: 11,
    backgroundColor: colors.primarySoft,
    padding: 12,
  },
  infoText: { flex: 1, fontSize: 12, lineHeight: 17, color: colors.text },
  resolutionBox: {
    borderRadius: 11,
    backgroundColor: colors.background,
    padding: 12,
    gap: 4,
  },
});
