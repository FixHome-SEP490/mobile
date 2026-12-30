import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Image, Linking, ScrollView, StatusBar, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AlertCircle, CheckCircle2, Plus, X } from 'lucide-react-native';
import * as ImagePicker from 'expo-image-picker';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import BackButton from '../../components/BackButton';
import BookingSessionPicker from '../../components/BookingSessionPicker';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import { servicesApi, type ServiceItem } from '../../api/services.api';
import { usersApi, type AddressData } from '../../api/users.api';
import { mediaApi } from '../../api/media.api';
import { createIdempotencyKey } from '../../utils/idempotency';
import { VISIT_DEVICE_LIMIT, visitGroupsApi } from '../../api/visit-groups.api';
import { iconSize, iconStroke, useAppTheme } from '../../constants/theme';
import type { RootStackParamList } from '../../types';
import { scheduleSummary, type BookingSchedule } from '../../utils/booking-session';
import { formatVnd } from '../../utils/format';
import { extractApiErrorMessage } from '../../utils/input-validation';
import PendingVisitLimitBanner from '../../components/PendingVisitLimitBanner';
import { summarizeVisitDevicePrices, visitPriceText } from '../../utils/visit-device-pricing';
import { addressReadyForBooking, isPendingVisitLimitError, isServiceAreaPausedError, pendingVisitLimitMessage, serviceAreaPausedMessage } from './customer-booking-create';
import ServiceAreaPausedBanner from '../../components/ServiceAreaPausedBanner';
import { VISIT_SEND_NO_ANSWER, VISIT_SEND_UNCLEAR, visitMayExist } from './customer-visit-send';
import {
  VISIT_DESCRIPTION_MAX,
  VISIT_PHOTOS_PER_DEVICE,
  addDevice,
  buildVisitDto,
  deviceComplete,
  devicePrice,
  deviceProblem,
  visitProblem,
  type VisitDeviceDraft,
  type VisitPhotoDraft,
} from './customer-visit-draft';
import PillText from '../../components/PillText';
import { InspectionFeeConsent, useInspectionFeeConsent } from '../../components/InspectionFeeConsent';
import { BookingGuaranteeChoice, InvitedContactNote, openGuaranteeTopUp, useBookingGuarantee } from '../../components/BookingGuaranteeChoice';
import { guaranteeRefusal } from '../../api/booking-guarantee.api';
import { formatAddressText, vnIncludes } from '../../utils/vn-text';
import { deviceNeedsInspectionFee, isInspectionFeeConsentError } from '../../api/inspection-fee.api';
import { isCatalogV2ServiceCode } from '../../api/catalog-pricing.api';

type CreateRoute = RouteProp<RootStackParamList, 'CustomerVisitCreate'>;

const photoType = (mime?: string | null, name?: string | null): VisitPhotoDraft['type'] | null => {
  const m = mime?.trim().toLowerCase();
  if (m === 'image/jpg' || m === 'image/jpeg') return 'image/jpeg';
  if (m === 'image/png') return 'image/png';
  if (m === 'image/webp') return 'image/webp';
  if (m) return null;
  const ext = name?.split('.').pop()?.toLowerCase();
  return ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : null;
};

/** Book 2-3 devices in one visit: one technician, one payment (web "Đặt nhiều thiết bị"). */
export default function CustomerVisitCreateScreen() {
  const { colors } = useAppTheme();
  const styles = useMemo(() => getStyles(colors), [colors]);
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const prefill = useRoute<CreateRoute>().params?.prefill;

  const [services, setServices] = useState<ServiceItem[]>([]);
  const [addresses, setAddresses] = useState<AddressData[]>([]);
  const [limit, setLimit] = useState(VISIT_DEVICE_LIMIT);
  const [hotline, setHotline] = useState<string | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  // Night 27/12: no answer from the server is not "multi-device booking is off"; it gets its own message and a retry.
  const [contactFailed, setContactFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [loadError, setLoadError] = useState('');
  const [devices, setDevices] = useState<VisitDeviceDraft[]>([]);
  // Every device is a chip in the strip; the form below edits the active one. `picking` is the service chooser (add a device, or change the active one's service).
  const [activeKey, setActiveKey] = useState('');
  const [picking, setPicking] = useState<'add' | 'change' | null>(null);
  const [query, setQuery] = useState('');
  const [formError, setFormError] = useState('');
  const [addressId, setAddressId] = useState('');
  // FINAL F05: the address the server refused as a paused area; cleared once another address is chosen.
  const [areaPaused, setAreaPaused] = useState<{ addressId: string; message: string } | null>(null);
  if (areaPaused && areaPaused.addressId !== addressId) setAreaPaused(null);
  // Addresses refused as paused during this session stay marked in the list, so the customer sees which to avoid.
  const [pausedAddressIds, setPausedAddressIds] = useState<string[]>([]);
  const [schedule, setSchedule] = useState<BookingSchedule | null>(null);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [error, setError] = useState('');
  const [pendingLimit, setPendingLimit] = useState('');
  // A send with no answer may have been saved. The server replays the same idempotency key, so "Kiểm tra lại" sends
  // again safely (night 27/12: it used to lock the button until the screen was left). Edits wait until it is settled.
  const [unknownOutcome, setUnknownOutcome] = useState(false);
  // The server failed while saving: sending again is safe with the same key, so the guarantee choice must stay the one already sent.
  const [unclear, setUnclear] = useState(false);
  const [consultText, setConsultText] = useState('');
  const [consultMsg, setConsultMsg] = useState('');
  const idempotencyKey = useRef(createIdempotencyKey('visit'));
  const prefilled = useRef(false);
  const keySeq = useRef(0);

  useEffect(() => {
    let live = true;
    void (async () => {
      const [contact, catalog, saved] = await Promise.allSettled([
        visitGroupsApi.contact(), servicesApi.getServices({ pageSize: 100 }), usersApi.getAddresses(),
      ]);
      if (!live) return;
      if (contact.status === 'fulfilled') { setContactFailed(false); setEnabled(contact.value.enabled); setLimit(contact.value.deviceLimit); setHotline(contact.value.hotline); }
      else setContactFailed(true);
      const list = catalog.status === 'fulfilled' ? catalog.value.data.filter((s) => s.isActive) : [];
      const addrs = saved.status === 'fulfilled' ? saved.value : [];
      setServices(list); setAddresses(addrs);
      const ready = addrs.filter(addressReadyForBooking);
      setAddressId((cur) => cur || (ready.find((a) => a.isDefault) ?? ready[0])?.id || '');
      if (catalog.status === 'rejected' && saved.status === 'rejected') setLoadError('Không tải được dịch vụ hoặc địa chỉ. Hãy thử lại khi có kết nối.');
      // Every device the assistant suggested loads as a chip, but stays unconfirmed until the customer checks it; nothing is sent on its own.
      if (!prefilled.current && prefill?.devices?.length) {
        prefilled.current = true;
        const max = contact.status === 'fulfilled' ? contact.value.deviceLimit : VISIT_DEVICE_LIMIT;
        const loaded: VisitDeviceDraft[] = prefill.devices.flatMap((suggestion, i) => {
          const svc = list.find((x) => x.id === suggestion.serviceId);
          return svc ? [{ key: `ai-${i}`, serviceId: svc.id, serviceName: svc.name, priceSummary: svc.priceSummary ?? null, description: suggestion.description, photos: (suggestion.photos ?? []).slice(0, VISIT_PHOTOS_PER_DEVICE), unconfirmed: true }] : [];
        }).slice(0, max);
        if (loaded.length) { setDevices(loaded); setActiveKey(loaded[0].key); }
      }
    })();
    return () => { live = false; };
  }, [prefill, reloadKey]);

  const active = devices.find((d) => d.key === activeKey) ?? devices[0];
  const atLimit = devices.length >= limit;
  const q = query.trim().toLowerCase();
  const matches = (q ? services.filter((s) => vnIncludes(s.name, q)) : services).slice(0, 8);
  const total = summarizeVisitDevicePrices(devices.map((d) => devicePrice(d.priceSummary)));
  const readyAddresses = addresses.filter(addressReadyForBooking);
  const problem = visitProblem(devices, readyAddresses.some((a) => a.id === addressId), schedule, limit);
  const unconfirmedCount = devices.filter((d) => d.unconfirmed).length;

  const patch = (key: string, change: Partial<VisitDeviceDraft>) => setDevices((list) => list.map((d) => (d.key === key ? { ...d, ...change } : d)));
  const openChip = (key: string) => { setActiveKey(key); setPicking(null); setFormError(''); };
  const startPick = (mode: 'add' | 'change') => { setPicking(mode); setQuery(''); setFormError(''); };
  const pickService = (s: ServiceItem) => {
    if (picking === 'add') {
      keySeq.current += 1;
      const device: VisitDeviceDraft = { key: `d-${keySeq.current}`, serviceId: s.id, serviceName: s.name, priceSummary: s.priceSummary ?? null, description: '', photos: [] };
      setDevices((list) => addDevice(list, device, limit));
      setActiveKey(device.key);
    } else if (active) patch(active.key, { serviceId: s.id, serviceName: s.name, priceSummary: s.priceSummary ?? null });
    setPicking(null);
  };
  const removeActive = () => {
    if (!active) return;
    const rest = devices.filter((d) => d.key !== active.key);
    setDevices(rest); setActiveKey(rest[0]?.key ?? ''); setFormError(''); setPicking(null);
  };
  const confirmActive = () => {
    if (!active) return;
    const issue = deviceProblem(active);
    if (issue) { setFormError(issue); return; }
    patch(active.key, { unconfirmed: false }); setFormError('');
  };
  const pickPhotos = async () => {
    if (!active || active.photos.length >= VISIT_PHOTOS_PER_DEVICE) return;
    try {
      const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) { setFormError('Cho phép truy cập thư viện ảnh để đính kèm ảnh sự cố.'); return; }
      const remaining = VISIT_PHOTOS_PER_DEVICE - active.photos.length;
      const result = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: remaining > 1, selectionLimit: remaining, quality: 1 });
      if (result.canceled) return;
      const usedElsewhere = new Set(devices.filter((d) => d.key !== active.key).flatMap((d) => d.photos.map((p) => p.uri)));
      const next = [...active.photos];
      for (const asset of result.assets) {
        const type = photoType(asset.mimeType, asset.fileName);
        if (!asset.uri || next.length >= VISIT_PHOTOS_PER_DEVICE || next.some((p) => p.uri === asset.uri)) continue;
        if (usedElsewhere.has(asset.uri)) { setFormError('Ảnh của mỗi thiết bị phải riêng biệt. Ảnh này đã dùng cho máy khác.'); continue; }
        if (!type) { setFormError('Ảnh phải có định dạng JPEG, PNG hoặc WebP.'); continue; }
        if (asset.fileSize && asset.fileSize > 10 * 1024 * 1024) { setFormError('Mỗi ảnh không được vượt quá 10 MiB.'); continue; }
        next.push({ uri: asset.uri, name: asset.fileName?.trim() || `visit-photo.${type.slice(6)}`, type });
      }
      patch(active.key, { photos: next });
    } catch { setFormError('Không thể mở thư viện ảnh. Hãy thử lại.'); }
  };

  const guarantee = useBookingGuarantee();
  const inspectionFee = useInspectionFeeConsent({ waived: guarantee.chosen });
  // Same rule as the server: a device quoted on site needs the customer's consent to the inspection fee.
  const needsInspectionFee = devices.some((d) => {
    const svc = services.find((x) => x.id === d.serviceId);
    return deviceNeedsInspectionFee({ catalogV2: isCatalogV2ServiceCode(d.serviceCode ?? svc?.code), pricingMode: svc?.pricingMode, preview: d.preview });
  });
  const feeBlocked = inspectionFee.blocked(needsInspectionFee) || guarantee.blocked;
  // A second tap before the button is drawn as busy sends nothing.
  const sendLock = useRef(false);
  const send = async () => {
    if (sendLock.current || busy || !schedule || problem || feeBlocked) return;
    sendLock.current = true;
    setBusy(true); setError('');
    let dispatched = false;
    try {
      // Upload each photo once; a retry reuses the ids already issued.
      const withUploads: VisitDeviceDraft[] = [];
      for (const device of devices) {
        const photos: VisitPhotoDraft[] = [];
        for (const photo of device.photos) {
          if (photo.uploadId) { photos.push(photo); continue; }
          const up = await mediaApi.uploadBookingPhoto({ uri: photo.uri, name: photo.name, type: photo.type });
          photos.push({ ...photo, uploadId: up.uploadId });
        }
        withUploads.push({ ...device, photos });
      }
      setDevices(withUploads);
      const dto = buildVisitDto({ devices: withUploads, addressId, schedule, note, idempotencyKey: idempotencyKey.current, aiSessionId: prefill?.aiSessionId, inspectionFeeConsent: inspectionFee.consentFor(needsInspectionFee), guaranteeConsent: guarantee.consent });
      dispatched = true;
      const visit = await visitGroupsApi.create(dto);
      navigation.replace('CustomerVisit', { visitGroupId: visit.id });
    } catch (e) {
      const refusal = guaranteeRefusal(e);
      const noAnswer = !(e as { response?: unknown })?.response;
      // The server answered, so an earlier unanswered send is settled by this reply (same key, no duplicate).
      if (!noAnswer) setUnknownOutcome(false);
      const mayExist = dispatched ? visitMayExist(e) : null;
      if (mayExist !== null) setUnclear(mayExist);
      if (isInspectionFeeConsentError(e)) void inspectionFee.onPolicyChanged(e);
      else if (refusal) guarantee.onRefused(refusal);
      else if (noAnswer && dispatched) { setUnknownOutcome(true); setError(VISIT_SEND_NO_ANSWER); }
      // A photo upload that got no answer: the visit itself was never sent.
      else if (noAnswer) setError('Chưa tải được ảnh lên. Vui lòng kiểm tra kết nối rồi thử lại.');
      else if (isServiceAreaPausedError(e)) { setReviewing(false); setAreaPaused({ addressId, message: serviceAreaPausedMessage(e) }); setPausedAddressIds((ids) => (ids.includes(addressId) ? ids : [...ids, addressId])); }
      else if (isPendingVisitLimitError(e)) { setReviewing(false); setPendingLimit(pendingVisitLimitMessage(e)); }
      else if (mayExist && guarantee.policy) setError(VISIT_SEND_UNCLEAR);
      else setError(extractApiErrorMessage(e, 'Chưa gửi được lượt sửa. Vui lòng kiểm tra thông tin rồi thử lại.'));
    } finally { sendLock.current = false; setBusy(false); }
  };

  const confirmSend = () => {
    if (problem || busy) { if (problem) setError(problem); return; }
    setError(''); setReviewing(true);
  };
  const address = readyAddresses.find((a) => a.id === addressId);
  const sendConsult = async () => {
    const message = consultText.trim();
    if (!message) return;
    try {
      await visitGroupsApi.consultation({ message, devices: devices.map((d) => d.serviceName) });
      setConsultText(''); setConsultMsg('Đã gửi yêu cầu hỗ trợ. FixHome sẽ liên hệ với bạn.');
    } catch (e) { setConsultMsg(extractApiErrorMessage(e, 'Chưa gửi được yêu cầu hỗ trợ. Vui lòng thử lại.')); }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'left', 'right']}>
      <StatusBar barStyle="dark-content" />
      <View style={styles.header}>
        <BackButton />
        <Text accessibilityRole="header" style={styles.headerTitle}>Đặt nhiều thiết bị</Text>
      </View>
      {contactFailed && enabled === null ? (
          <View style={styles.center} testID="visit-load-failed">
            <Text style={styles.hint}>Chưa tải được thông tin đặt nhiều thiết bị. Vui lòng kiểm tra kết nối rồi thử lại.</Text>
            <TouchableOpacity testID="visit-load-retry" style={styles.secondary} onPress={() => { setContactFailed(false); setLoadError(''); setReloadKey((k) => k + 1); }} accessibilityRole="button"><Text style={styles.secondaryText}>Thử lại</Text></TouchableOpacity>
            <TouchableOpacity style={styles.secondary} onPress={() => navigation.goBack()} accessibilityRole="button"><Text style={styles.secondaryText}>Quay lại</Text></TouchableOpacity>
          </View>
        ) : enabled === null ? (
        <View style={{ flex: 1, paddingTop: 8 }} accessibilityRole="progressbar" accessibilityLabel="Đang tải">
          <CustomerSkeleton variant="orderDetail" rows={3} />
        </View>
      ) : enabled === false ? (
          <View style={styles.center}>
            <Text style={styles.hint}>Hiện chưa đặt được nhiều thiết bị trong một lượt. Bạn có thể đặt từng thiết bị.</Text>
            <TouchableOpacity style={styles.secondary} onPress={() => navigation.goBack()} accessibilityRole="button"><Text style={styles.secondaryText}>Quay lại</Text></TouchableOpacity>
          </View>
        ) : reviewing && schedule ? (
          <ScrollView contentContainerStyle={styles.body} testID="visit-review">
            <Text style={styles.section}>Xem lại yêu cầu</Text>
            <Text style={styles.hint}>Kiểm tra thông tin trước khi gửi. Yêu cầu chưa được tạo và ảnh chưa tải lên, chỉ gửi sau khi bạn xác nhận.</Text>
            {devices.map((d, i) => (
              <View key={d.key} style={styles.card} testID={`visit-review-device-${i + 1}`}>
                <Text style={styles.title}>Máy {i + 1} · {d.serviceName}</Text>
                <Text style={styles.value}>{d.description}</Text>
                {d.photos.length > 0 && (
                  <View style={styles.photoRow}>
                    {d.photos.map((p, n) => <Image key={p.uri} source={{ uri: p.uri }} style={styles.photoImg} accessibilityLabel={`Ảnh máy ${i + 1}, ${n + 1}`} />)}
                  </View>
                )}
                <Text style={styles.hint}>Giá công tạm tính: {visitPriceText(summarizeVisitDevicePrices([devicePrice(d.priceSummary)]), formatVnd) || 'Thợ báo giá tại nhà'}</Text>
              </View>
            ))}
            <View style={styles.card}>
              <Text style={styles.hint}>Địa chỉ sửa chữa</Text>
              <Text style={styles.value}>{[address?.label, formatAddressText([address?.line1, address?.ward, address?.district, address?.province])].filter(Boolean).join(' · ')}</Text>
              <Text style={styles.hint}>Ngày và giờ</Text>
              <Text style={styles.value}>{scheduleSummary(schedule)}</Text>
              {!!note.trim() && <><Text style={styles.hint}>Ghi chú cho thợ</Text><Text style={styles.value}>{note.trim()}</Text></>}
              <Text style={styles.hint}>Tổng giá công tạm tính</Text>
              <Text style={styles.value}>{visitPriceText(total, formatVnd) || 'Thợ báo giá tại nhà'}</Text>
            </View>
            <InspectionFeeConsent state={inspectionFee} required={needsInspectionFee} disabled={busy} />
            <BookingGuaranteeChoice state={guarantee} disabled={busy || unclear} onTopUp={() => openGuaranteeTopUp(navigation, guarantee)} />
            {guarantee.contactNotice ? <InvitedContactNote /> : null}
            {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
            <TouchableOpacity
              testID="visit-review-send"
              style={[styles.primary, (busy || feeBlocked) && styles.disabled]}
              disabled={busy || feeBlocked}
              onPress={() => void send()}
              accessibilityRole="button"
              accessibilityState={{ disabled: busy || feeBlocked, busy }}
            >
              {busy ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.primaryText}>{unknownOutcome ? 'Kiểm tra lại' : 'Gửi yêu cầu'}</Text>}
            </TouchableOpacity>
            <TouchableOpacity testID="visit-review-edit" style={[styles.secondary, (busy || unknownOutcome) && styles.disabled]} disabled={busy || unknownOutcome} onPress={() => setReviewing(false)} accessibilityRole="button">
              <Text style={styles.secondaryText}>Chỉnh sửa</Text>
            </TouchableOpacity>
          </ScrollView>
        ) : (
          <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
            {!!loadError && <Text accessibilityRole="alert" style={styles.error}>{loadError}</Text>}
            <Text style={styles.hint}>Thêm từ 2 đến {limit} dịch vụ. Chọn từng máy để nhập mô tả và ảnh. Một kỹ thuật viên nhận cả lượt, bạn thanh toán một lần cho máy đã sửa xong.</Text>

            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow} accessibilityRole="tablist" testID="visit-chips">
              {devices.map((d, i) => {
                const selected = d.key === active?.key && !picking;
                const done = deviceComplete(d);
                return (
                  <TouchableOpacity
                    key={d.key}
                    testID={`visit-chip-${i + 1}`}
                    style={[styles.chip, selected && styles.chipOn]}
                    onPress={() => openChip(d.key)}
                    accessibilityRole="tab"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`Máy ${i + 1}, ${d.serviceName}, ${done ? 'đã đủ thông tin' : 'cần bổ sung'}`}
                  >
                    {done
                      ? <CheckCircle2 size={iconSize.sm} color={colors.tone.success.fg} strokeWidth={iconStroke} />
                      : <AlertCircle size={iconSize.sm} color={colors.tone.warning.fg} strokeWidth={iconStroke} />}
                    <Text style={selected ? styles.chipTextOn : styles.chipText} numberOfLines={1}>Máy {i + 1} · {d.serviceName}</Text>
                  </TouchableOpacity>
                );
              })}
              {!atLimit && !busy && (
                <TouchableOpacity testID="visit-add-device" style={[styles.chip, styles.chipAdd, picking === 'add' && styles.chipOn]} onPress={() => startPick('add')} accessibilityRole="button" accessibilityLabel="Thêm dịch vụ">
                  <Plus size={iconSize.sm} color={colors.primaryStrong} strokeWidth={iconStroke} />
                  <PillText style={styles.chipAddText}>Thêm dịch vụ</PillText>
                </TouchableOpacity>
              )}
            </ScrollView>
            {devices.length === 0 && !picking && <Text style={styles.hint}>Chưa có dịch vụ nào. Bấm “Thêm dịch vụ” để bắt đầu.</Text>}
            {unconfirmedCount > 0 && <Text style={styles.hint}>Trợ lý AI gợi ý {unconfirmedCount} máy. Mở từng máy để kiểm tra rồi xác nhận trước khi gửi.</Text>}

            {picking && (
              <View style={styles.card} testID="visit-service-picker">
                <Text style={styles.title}>{picking === 'add' ? `Chọn dịch vụ cho máy ${devices.length + 1}` : 'Đổi dịch vụ'}</Text>
                <TextInput value={query} onChangeText={setQuery} placeholder="Tìm dịch vụ" accessibilityLabel="Tìm dịch vụ" placeholderTextColor={colors.muted} style={styles.input} />
                {matches.map((s) => (
                  <TouchableOpacity key={s.id} style={styles.option} accessibilityRole="button" testID={`visit-service-${s.id}`} onPress={() => pickService(s)}>
                    <Text style={styles.value}>{s.name}</Text>
                  </TouchableOpacity>
                ))}
                {matches.length === 0 && <Text style={styles.hint}>Không tìm thấy dịch vụ phù hợp.</Text>}
                <TouchableOpacity style={styles.secondary} onPress={() => setPicking(null)} accessibilityRole="button"><Text style={styles.secondaryText}>Hủy</Text></TouchableOpacity>
              </View>
            )}

            {active && !picking && (
              <View style={styles.card} testID="visit-device-form">
                <View style={styles.row}>
                  <Text style={styles.title}>Máy {devices.indexOf(active) + 1}: {active.serviceName}</Text>
                </View>
                {!busy && (
                  <TouchableOpacity style={styles.linkBtn} onPress={() => startPick('change')} accessibilityRole="button" accessibilityLabel="Đổi dịch vụ"><Text style={styles.link}>Đổi dịch vụ</Text></TouchableOpacity>
                )}
                {active.unconfirmed && <Text style={styles.notice}>Trợ lý AI gợi ý máy này. Kiểm tra mô tả, thêm ảnh nếu có rồi bấm “Xác nhận máy này”.</Text>}
                {/* UAT 28/12: with the keyboard up the card title scrolls away; the field itself says which device it belongs to. */}
                <Text style={styles.fieldLabel} testID="visit-description-label">Mô tả tình trạng máy {devices.indexOf(active) + 1} ({active.serviceName})</Text>
                <TextInput value={active.description} onChangeText={(t) => patch(active.key, { description: t })} multiline maxLength={VISIT_DESCRIPTION_MAX}
                  editable={!busy} placeholder={`Máy ${devices.indexOf(active) + 1} đang gặp vấn đề gì?`} accessibilityLabel="Mô tả tình trạng" accessibilityHint={`Cho máy ${devices.indexOf(active) + 1}, ${active.serviceName}`} placeholderTextColor={colors.muted} style={[styles.input, styles.multiline]} />
                <View style={styles.row}>
                  <Text style={styles.hint}>Ảnh {active.photos.length}/{VISIT_PHOTOS_PER_DEVICE}</Text>
                  <TouchableOpacity style={styles.secondary} onPress={() => void pickPhotos()} disabled={busy || active.photos.length >= VISIT_PHOTOS_PER_DEVICE} accessibilityRole="button"><Text style={styles.secondaryText}>Thêm ảnh</Text></TouchableOpacity>
                </View>
                {active.photos.length > 0 && (
                  <View style={styles.photoRow}>
                    {active.photos.map((p, i) => (
                      <View key={p.uri} style={styles.photo}>
                        <Image source={{ uri: p.uri }} style={styles.photoImg} accessibilityLabel={`Ảnh ${i + 1}`} />
                        {!busy && (
                          <TouchableOpacity style={styles.photoX} hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }} onPress={() => patch(active.key, { photos: active.photos.filter((x) => x.uri !== p.uri) })} accessibilityRole="button" accessibilityLabel={`Bỏ ảnh ${i + 1}`}>
                            <X size={iconSize.sm} color={colors.surface} strokeWidth={iconStroke} />
                          </TouchableOpacity>
                        )}
                      </View>
                    ))}
                  </View>
                )}
                {!!formError && <Text accessibilityRole="alert" style={styles.error}>{formError}</Text>}
                {active.unconfirmed && (
                  <TouchableOpacity style={styles.primary} testID="visit-device-confirm" onPress={confirmActive} accessibilityRole="button"><Text style={styles.primaryText}>Xác nhận máy này</Text></TouchableOpacity>
                )}
                {!busy && (
                  <TouchableOpacity style={styles.linkBtn} testID="visit-device-remove" onPress={removeActive} accessibilityRole="button" accessibilityLabel={`Xóa máy ${devices.indexOf(active) + 1}`}><Text style={styles.danger}>Xóa máy này</Text></TouchableOpacity>
                )}
              </View>
            )}

            {atLimit && (
              <View style={styles.card}>
                <Text style={styles.title}>Đã đủ {limit}/{limit} thiết bị</Text>
                <Text style={styles.hint}>Cần sửa thêm? Liên hệ FixHome để được hỗ trợ.</Text>
                {!!hotline && <TouchableOpacity style={styles.linkBtn} onPress={() => void Linking.openURL(`tel:${hotline}`)} accessibilityRole="link"><Text style={styles.link}>Gọi {hotline}</Text></TouchableOpacity>}
                <TextInput value={consultText} onChangeText={setConsultText} multiline maxLength={1000} placeholder="Nội dung cần hỗ trợ" accessibilityLabel="Nội dung cần hỗ trợ" placeholderTextColor={colors.muted} style={[styles.input, styles.multiline]} />
                <TouchableOpacity style={styles.secondary} onPress={() => void sendConsult()} accessibilityRole="button"><Text style={styles.secondaryText}>Liên hệ FixHome hỗ trợ</Text></TouchableOpacity>
                {!!consultMsg && <Text style={styles.hint} accessibilityLiveRegion="polite">{consultMsg}</Text>}
              </View>
            )}

            {devices.length >= 1 && (
              <>
                <Text style={styles.section}>Địa chỉ sửa chữa</Text>
                {!!areaPaused && (
                  <ServiceAreaPausedBanner message={areaPaused.message} onChooseAddress={() => setAreaPaused(null)} onDismiss={() => setAreaPaused(null)} />
                )}
                {readyAddresses.length === 0 && <Text style={styles.error}>Chưa có địa chỉ có vị trí hợp lệ. Thêm địa chỉ trong Hồ sơ rồi quay lại.</Text>}
                {readyAddresses.map((a) => (
                  <TouchableOpacity key={a.id} style={[styles.option, addressId === a.id && styles.optionOn]} onPress={() => setAddressId(a.id)} accessibilityRole="radio" accessibilityState={{ selected: addressId === a.id }}>
                    <Text style={styles.value}>{a.label || 'Địa chỉ'}</Text>
                    <Text style={styles.hint}>{formatAddressText([a.line1, a.ward, a.district, a.province])}</Text>
                    {pausedAddressIds.includes(a.id) && <Text testID={`visit-address-paused-${a.id}`} style={styles.error}>Khu vực đang tạm dừng nhận đơn mới</Text>}
                  </TouchableOpacity>
                ))}
                <Text style={styles.section}>Thời gian hẹn</Text>
                <BookingSessionPicker value={schedule} onChange={setSchedule} />
                <TextInput value={note} onChangeText={setNote} multiline maxLength={1000} placeholder="Ghi chú cho thợ (không bắt buộc)" accessibilityLabel="Ghi chú cho thợ" placeholderTextColor={colors.muted} style={[styles.input, styles.multiline]} />
                <View style={styles.card} testID="visit-summary">
                  <Text style={styles.title}>Thiết bị trong lượt {devices.length}/{limit}</Text>
                  <Text style={styles.hint}>Giá công tạm tính: {visitPriceText(total, formatVnd) || 'Thợ báo giá tại nhà'}</Text>
                  <Text style={styles.hint}>{total.kind === 'firm' ? 'Tiền công theo phạm vi đã xác nhận; chưa gồm linh kiện (thợ khai trong báo giá) và tiền công phát sinh ngoài phạm vi. Kỹ thuật viên cần gửi báo giá, bạn duyệt trước khi thực hiện.' : 'Đây là giá tham khảo. Thợ báo giá từng máy, bạn duyệt máy nào thì sửa máy đó.'}</Text>
                </View>
                <Text style={styles.hint} testID="visit-tech-sees">Kỹ thuật viên sẽ xem mô tả và ảnh của từng máy trước khi nhận lượt (không thấy địa chỉ hay số điện thoại).</Text>
                {devices.length < 2 && <Text style={styles.hint}>Hiện có 1 thiết bị. Thêm ít nhất 1 thiết bị nữa, hoặc đặt lịch thông thường cho 1 máy.</Text>}
                {devices.length >= 2 && !!problem && !error && <Text style={styles.hint} testID="visit-problem">{problem}</Text>}
                {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
                {!!pendingLimit && (
                  <PendingVisitLimitBanner
                    message={pendingLimit}
                    onView={() => {
                      setPendingLimit('');
                      const root = navigation as unknown as { navigate: (name: 'CustomerMain', params: { screen: 'Bookings' }) => void };
                      root.navigate('CustomerMain', { screen: 'Bookings' });
                    }}
                    onDismiss={() => setPendingLimit('')}
                  />
                )}
                <TouchableOpacity
                  testID="visit-submit"
                  style={[styles.primary, (busy || unknownOutcome || !!problem) && styles.disabled]}
                  disabled={busy || unknownOutcome || !!problem}
                  onPress={confirmSend}
                  accessibilityRole="button"
                  accessibilityState={{ disabled: busy || unknownOutcome || !!problem, busy }}
                >
                  {busy ? <ActivityIndicator color={colors.surface} /> : <Text style={styles.primaryText}>{`Xem lại và gửi ${devices.length} thiết bị`}</Text>}
                </TouchableOpacity>
              </>
            )}
          </ScrollView>
        )}
    </SafeAreaView>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 8, gap: 4 },
  headerTitle: { flex: 1, fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  body: { padding: 16, gap: 12, paddingBottom: 48 },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, gap: 16 },
  card: { backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 16, gap: 8 },
  title: { flex: 1, fontSize: 16, lineHeight: 24, fontWeight: '600', color: colors.text },
  section: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text, marginTop: 4 },
  value: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.text },
  hint: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  fieldLabel: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  notice: { fontSize: 14, lineHeight: 20, color: colors.tone.warning.text, backgroundColor: colors.tone.warning.bg, borderRadius: 8, padding: 8 },
  link: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.primaryStrong },
  linkBtn: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  danger: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.tone.danger.text },
  error: { fontSize: 14, lineHeight: 20, color: colors.tone.danger.text },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  chipRow: { gap: 8, paddingVertical: 4, alignItems: 'center' },
  chip: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, maxWidth: 240, paddingHorizontal: 14, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  chipOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  chipText: { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.textSecondary },
  chipTextOn: { flexShrink: 1, fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.primaryStrong },
  chipAdd: { borderStyle: 'dashed', borderColor: colors.primary },
  chipAddText: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.primaryStrong },
  photoRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  photo: { width: 72, height: 72, borderRadius: 8, overflow: 'visible' },
  photoImg: { width: 72, height: 72, borderRadius: 8, backgroundColor: colors.border },
  photoX: { position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.text },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 8, color: colors.text, backgroundColor: colors.surface },
  multiline: { minHeight: 96, textAlignVertical: 'top' },
  option: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, padding: 12, justifyContent: 'center', gap: 2, backgroundColor: colors.surface },
  optionOn: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  primary: { minHeight: 48, borderRadius: 14, backgroundColor: colors.primaryStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  primaryText: { color: colors.surface, fontSize: 14, fontWeight: '600' },
  secondary: { minHeight: 48, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 16 },
  secondaryText: { color: colors.text, fontSize: 14, fontWeight: '600' },
  disabled: { opacity: 0.5 },
});
