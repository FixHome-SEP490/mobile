import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Camera, Circle, CircleDot, Package, Square, SquareCheck, X } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import BackButton from '../../../components/BackButton';
import PillText from '../../../components/PillText';
import { technicianWarrantyApi } from '../../../api/technician-warranty.api';
import type { EvidenceUploadImage, OldPartDisposition, PartDeclarationPatch, PartDeclarationView } from '../../../api/orders.api';
import PhotoDraftGallery from '../../../components/technician/PhotoDraftGallery';
import { lightTheme as colors, spacing } from '../../../constants/theme';
import { extractApiErrorMessage } from '../../../utils/input-validation';
import { ReadOnlyNotice } from '../shared/TaskScreenShell';
import { partWarrantyText } from '../shared/PartDeclarationEditor';
import { captureCameraPhoto } from './camera-capture';
import { StepHeader } from './PartRecordsScreen';
import { normalizeShot } from './evidence-image';

type Kind = 'part_old' | 'part_new' | 'part_installed' | 'part_receipt';
const KIND_KEY = { part_old: 'partOld', part_new: 'partNew', part_installed: 'partInstalled', part_receipt: 'partReceipt' } as const;

/** What is still missing before the record can be finished; mirrors the server rule (`computeMissing`) so the button explains itself. */
export function replacementMissing(decl: PartDeclarationView, f: { noOldPart: boolean; noOldPartReason: string; disposition: OldPartDisposition | null; serial: string; noSerial: boolean }, paid = false, receiptAmount = ''): string[] {
  const out: string[] = [];
  if (f.noOldPart) { if (!f.noOldPartReason.trim()) out.push('lý do không có linh kiện cũ'); }
  else {
    if (decl.photos.partOld.length < 1) out.push('ảnh linh kiện cũ đã tháo');
    if (!f.disposition) out.push('ai giữ linh kiện cũ');
  }
  if (decl.photos.partNew.length < 1) out.push('ảnh linh kiện mới');
  if (!f.noSerial && !f.serial.trim()) out.push('số serial');
  if (decl.photos.partInstalled.length < 1) out.push('ảnh đã lắp kèm tem');
  if (paid) {
    if (decl.photos.partReceipt.length < 1) out.push('ảnh hóa đơn mua linh kiện');
    if (!(Number(receiptAmount) > 0)) out.push('số tiền trên hóa đơn');
  }
  return out;
}

/** "Đã thay linh kiện này" for each part installed on the original job; opens the record of the new part. */
export function WarrantyPartReplacementList({ claimId, parts, locked, onChanged, paid = false }: { claimId: string; parts: PartDeclarationView[]; locked: boolean; onChanged: () => void; /** The claim was handed to another technician: price and receipt are required. */ paid?: boolean }) {
  const [target, setTarget] = useState<PartDeclarationView | null>(null);
  if (!parts.length) return null;
  return (
    <View style={styles.list}>
      <Text style={styles.hint}>Thay linh kiện mới trong lượt này? Ghi hồ sơ linh kiện mới, hồ sơ cũ được giữ lại để đối chiếu.</Text>
      {parts.map(part => (
        <View key={part.id} style={styles.row}>
          <View style={styles.rowCopy}>
            <Text style={styles.rowName} numberOfLines={2}>{part.name}</Text>
            <Text style={styles.rowMeta}>{[part.noSerial ? 'Không có serial' : part.serial || 'Chưa có serial', partWarrantyText(part)].filter(Boolean).join(' · ')}</Text>
          </View>
          <Pressable
            testID={`warranty-replace-${part.id}`}
            accessibilityRole="button"
            accessibilityLabel={`Đã thay linh kiện ${part.name}`}
            disabled={locked}
            onPress={() => setTarget(part)}
            style={[styles.outlineBtn, locked && styles.dim]}
          >
            <Text style={styles.outlineBtnText}>Đã thay</Text>
          </Pressable>
        </View>
      ))}
      {target ? <ReplacementForm claimId={claimId} old={target} onClose={() => setTarget(null)} onDone={() => { setTarget(null); onChanged(); }} paid={paid} /> : null}
    </View>
  );
}

function ReplacementForm({ claimId, old, onClose, onDone, paid }: { claimId: string; old: PartDeclarationView; onClose: () => void; onDone: () => void; paid: boolean }) {
  const [price, setPrice] = useState('');
  const [warrantyDays, setWarrantyDays] = useState('');
  const bought = old.source !== 'customer_supplied';
  const daysOk = !bought || (/^\d+$/.test(warrantyDays) && Number(warrantyDays) <= 3650);
  const [receiptAmount, setReceiptAmount] = useState('');
  const [decl, setDecl] = useState<PartDeclarationView | null>(null);
  const [name, setName] = useState(old.name);
  const [brandModel, setBrandModel] = useState(old.brandModel ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [serial, setSerial] = useState('');
  const [noSerial, setNoSerial] = useState(false);
  const [noOldPart, setNoOldPart] = useState(false);
  const [noOldPartReason, setNoOldPartReason] = useState('');
  const [disposition, setDisposition] = useState<OldPartDisposition | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<Kind, EvidenceUploadImage>>>({});
  const [saving, setSaving] = useState(false);
  // Autosave like the part records screen: toggles and choices save at once, typed text a moment after the last key or on leaving the field.
  const [timers] = useState(() => new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => () => { timers.forEach(t => clearTimeout(t)); }, [timers]);
  const saveNow = async (patch: PartDeclarationPatch) => {
    if (!decl) return;
    setSaving(true);
    try { await technicianWarrantyApi.savePartReplacement(claimId, decl.id, patch); setError(null); }
    catch (err) { setError(extractApiErrorMessage(err, 'Chưa lưu được thay đổi. Vui lòng thử lại.')); }
    finally { setSaving(false); }
  };
  const saveSoon = (key: string, patch: PartDeclarationPatch, delay = 700) => {
    const old = timers.get(key); if (old) clearTimeout(old);
    timers.set(key, setTimeout(() => { timers.delete(key); void saveNow(patch); }, delay));
  };
  const saveNowKey = (key: string, patch: PartDeclarationPatch) => {
    const old = timers.get(key); if (old) { clearTimeout(old); timers.delete(key); }
    void saveNow(patch);
  };

  const run = async (work: () => Promise<void>, fallback: string) => {
    setBusy(true); setError(null);
    try { await work(); } catch (err) { setError(extractApiErrorMessage(err, fallback)); } finally { setBusy(false); }
  };
  const begin = () => run(async () => {
    const view = await technicianWarrantyApi.startPartReplacement(claimId, { replacesId: old.id, name: name.trim() || undefined, brandModel: brandModel.trim() || null, ...(paid ? { referencePriceVnd: Number(price) } : {}), ...(bought ? { warrantyDays: Number(warrantyDays) } : {}) });
    setDecl(view);
    // A record left unfinished comes back with what was already typed.
    setSerial(view.serial ?? ''); setNoSerial(view.noSerial); setNoOldPart(view.noOldPart);
    setNoOldPartReason(view.noOldPartReason ?? ''); setDisposition(view.oldPartDisposition);
    setReceiptAmount(view.receiptAmountVnd ? String(view.receiptAmountVnd) : '');
  }, 'Chưa bắt đầu được hồ sơ linh kiện thay thế. Vui lòng thử lại.');
  const take = (kind: Kind) => run(async () => {
    const shot = await captureCameraPhoto();
    if (!shot.ok) { if (shot.reason !== 'cancelled') setError(shot.message); return; }
    const asset = await normalizeShot(shot.asset, kind);
    setDrafts(p => ({ ...p, [kind]: asset }));
    // Sent at once like the part records screen; if it fails the photo stays as a draft with "Dùng ảnh này" to retry.
    if (decl) { setDecl(await technicianWarrantyApi.uploadPartReplacementPhoto(claimId, decl.id, kind, asset)); dropDraft(kind); }
  }, 'Chưa tải được ảnh lên máy chủ. Vui lòng thử gửi lại.');
  const dropDraft = (kind: Kind) => setDrafts(p => { const { [kind]: _gone, ...rest } = p; return rest; });
  const send = (kind: Kind) => run(async () => {
    const image = drafts[kind];
    if (!decl || !image) return;
    setDecl(await technicianWarrantyApi.uploadPartReplacementPhoto(claimId, decl.id, kind, image));
    dropDraft(kind);
  }, 'Chưa tải được ảnh lên máy chủ. Vui lòng thử gửi lại.');
  const removePhoto = (evidenceId: string) => run(async () => {
    if (decl) setDecl(await technicianWarrantyApi.deletePartReplacementPhoto(claimId, decl.id, evidenceId));
  }, 'Không xóa được ảnh này. Vui lòng thử lại.');
  const photoCount = (k: Kind) => decl?.photos[KIND_KEY[k]].length ?? 0;
  const oldDone = noOldPart ? !!noOldPartReason.trim() : photoCount('part_old') >= 1 && !!disposition;
  const newDone = photoCount('part_new') >= 1 && (noSerial || !!serial.trim());
  const installedDone = photoCount('part_installed') >= 1;
  const receiptDone = photoCount('part_receipt') >= 1 && Number(receiptAmount) > 0;
  const missing = decl ? replacementMissing(decl, { noOldPart, noOldPartReason, disposition, serial, noSerial }, paid, receiptAmount) : [];
  const finish = () => run(async () => {
    if (!decl) return;
    await technicianWarrantyApi.installPartReplacement(claimId, decl.id, {
      noSerial, serial: noSerial ? null : serial.trim(),
      noOldPart, noOldPartReason: noOldPart ? noOldPartReason.trim() : null,
      oldPartDisposition: noOldPart ? null : disposition,
      ...(paid ? { receiptAmountVnd: Number(receiptAmount) } : {}),
    });
    onDone();
  }, 'Chưa hoàn tất được hồ sơ linh kiện. Vui lòng thử lại.');
  const discard = () => run(async () => {
    if (decl) await technicianWarrantyApi.discardPartReplacement(claimId, decl.id);
    onClose();
  }, 'Chưa bỏ được bản ghi. Vui lòng thử lại.');

  const photoBlock = (kind: Kind, title: string, hint: string) => {
    if (!decl) return null;
    const sent = decl.photos[KIND_KEY[kind]];
    const draft = drafts[kind];
    return (
      <View style={styles.block} testID={`replace-block-${kind}`}>
        <Text style={styles.blockTitle}>{title}</Text>
        <Text style={styles.hint}>{hint}</Text>
        {sent.length ? (
          <View style={styles.thumbs}>
            {sent.map((p, i) => (
              <View key={p.id}>
                <Image source={{ uri: p.mediaUrl }} accessibilityIgnoresInvertColors accessibilityLabel={`${title} ${i + 1}`} style={styles.thumb} />
                <Pressable accessibilityRole="button" accessibilityLabel={`Xóa ${title.toLowerCase()} ${i + 1}`} disabled={busy} onPress={() => void removePhoto(p.id)} style={styles.thumbX}>
                  <X size={12} color={colors.surface} />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}
        {draft ? (
          <View style={styles.draft}>
            <PhotoDraftGallery photos={[draft]} index={0} onSelect={() => undefined} label={`${title} vừa chụp`} />
            <Pressable testID={`replace-send-${kind}`} accessibilityRole="button" accessibilityLabel={`Gửi lại ảnh ${title.toLowerCase()}`} disabled={busy} onPress={() => void send(kind)} style={[styles.primaryBtn, busy && styles.dim]}>
              <Text style={styles.primaryBtnText}>{busy ? 'Đang gửi ảnh…' : 'Gửi lại ảnh'}</Text>
            </Pressable>
          </View>
        ) : sent.length < 5 ? (
          <Pressable testID={`replace-capture-${kind}`} accessibilityRole="button" accessibilityLabel={`Chụp ${title.toLowerCase()}`} disabled={busy} onPress={() => void take(kind)} style={[styles.outlineBtn, busy && styles.dim]}>
            <Camera size={16} strokeWidth={1.75} color={colors.primaryStrong} />
            <Text style={styles.outlineBtnText}>{sent.length ? 'Chụp thêm' : 'Chụp ảnh'}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  };
  const toggleNoOld = (v: boolean) => {
    setNoOldPart(v);
    if (!v) saveNowKey('noOld', { noOldPart: false, ...(disposition ? { oldPartDisposition: disposition } : {}) });
    else if (noOldPartReason.trim()) saveNowKey('noOld', { noOldPart: true, noOldPartReason: noOldPartReason.trim() });
  };
  const toggleNoSerial = (v: boolean) => {
    setNoSerial(v);
    saveNowKey('noSerial', v ? { noSerial: true } : { noSerial: false, serial: serial.trim() || null });
  };
  const check = (on: boolean, label: string, set: (v: boolean) => void, testID: string) => (
    <Pressable testID={testID} accessibilityRole="checkbox" accessibilityState={{ checked: on }} disabled={busy} onPress={() => set(!on)} style={styles.checkRow}>
      {on ? <SquareCheck size={22} strokeWidth={2} color={colors.primaryStrong} /> : <Square size={22} strokeWidth={1.75} color={colors.textSecondary} />}
      <Text style={styles.checkText}>{label}</Text>
    </Pressable>
  );
  const radio = (value: OldPartDisposition, label: string) => {
    const on = disposition === value;
    return (
      <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: on }} disabled={busy} onPress={() => { setDisposition(value); saveNowKey('disposition', { oldPartDisposition: value, noOldPart: false }); }} style={styles.checkRow}>
        {on ? <CircleDot size={20} strokeWidth={2} color={colors.primaryStrong} /> : <Circle size={20} strokeWidth={1.75} color={colors.muted} />}
        <Text style={styles.checkText}>{label}</Text>
      </Pressable>
    );
  };

  return (
    <Modal visible animationType="slide" onRequestClose={onClose}>
      <SafeAreaView edges={['top', 'left', 'right']} style={styles.screen}>
        <View style={styles.header}>
          <BackButton onPress={busy ? () => undefined : onClose} />
          <Text accessibilityRole="header" style={styles.title}>Thay linh kiện</Text>
          <View style={{ width: 44 }} />
        </View>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          {!decl ? <ReadOnlyNotice>{`Bạn đang thay linh kiện ${old.name}.`}</ReadOnlyNotice> : null}
          {!decl ? (
            <View style={styles.block}>
              <Text style={styles.blockTitle}>Linh kiện mới</Text>
              <Text style={styles.hint}>Đã điền sẵn theo linh kiện cũ.</Text>
              <Text style={styles.label}>Tên linh kiện</Text>
              <TextInput accessibilityLabel="Tên linh kiện mới" value={name} onChangeText={setName} maxLength={200} placeholder="Tên linh kiện mới" placeholderTextColor={colors.muted} style={styles.input} />
              <Text style={styles.label}>Hãng hoặc model (nếu có)</Text>
              <TextInput accessibilityLabel="Hãng hoặc model" value={brandModel} onChangeText={setBrandModel} maxLength={200} placeholder="Hãng hoặc model (nếu có)" placeholderTextColor={colors.muted} style={styles.input} />
              {paid ? (
                <>
                  <Text style={styles.label}>Giá linh kiện bạn đã mua (đ)</Text>
                  <Text style={styles.hint}>FixHome trả theo giá thật, cần ảnh hóa đơn ở bước sau.</Text>
                  <TextInput testID="replace-price" accessibilityLabel="Giá linh kiện thay thế" value={price} onChangeText={t => setPrice(t.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={9} placeholder="Giá linh kiện (đ)" placeholderTextColor={colors.muted} style={styles.input} />
                </>
              ) : null}
              {bought ? (
                <>
                  <Text style={styles.label}>Bạn bảo hành linh kiện mới (ngày)</Text>
                  <Text style={styles.hint}>Nhập 0 nếu không bảo hành. Đây là cam kết của bạn, FixHome chỉ bảo hành tiền công.</Text>
                  <TextInput testID="replace-warranty-days" accessibilityLabel="Số ngày bảo hành linh kiện thay thế" value={warrantyDays} onChangeText={t => setWarrantyDays(t.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={4} placeholder="Ví dụ: 90 (0 nếu không bảo hành)" placeholderTextColor={colors.muted} style={styles.input} />
                </>
              ) : null}
              <Pressable testID="replace-begin" accessibilityRole="button" disabled={busy || !name.trim() || !daysOk || (paid && !(Number(price) > 0))} onPress={() => void begin()} style={[styles.primaryBtn, (busy || !name.trim() || !daysOk || (paid && !(Number(price) > 0))) && styles.dim]}>
                <Text style={styles.primaryBtnText}>{busy ? 'Đang mở hồ sơ…' : 'Tiếp tục'}</Text>
              </Pressable>
            </View>
          ) : (
            <>
              <View style={styles.block} testID="replace-summary">
                <View style={styles.cardHead}>
                  <View style={styles.iconTile}><Package size={18} strokeWidth={1.75} color={colors.primaryStrong} /></View>
                  <Text accessibilityRole="header" style={[styles.blockTitle, { flex: 1 }]}>{decl.name}</Text>
                  <View style={styles.badge}><PillText style={styles.badgeText}>{missing.length ? 'Đang ghi' : 'Đã đủ'}</PillText></View>
                </View>
                <Text style={styles.hint}>{`Thay cho ${old.name}. Tự động lưu.`}</Text>
                <View style={[styles.savingRow, !saving && { opacity: 0 }]} accessibilityElementsHidden={!saving}>
                  <ActivityIndicator size="small" color={colors.primaryStrong} />
                  <Text style={styles.hint}>Đang lưu thay đổi…</Text>
                </View>
              </View>
              <View style={styles.block}>
                <StepHeader step={1} title="Linh kiện cũ đã tháo" hint="Chụp ảnh linh kiện vừa tháo ra khỏi thiết bị và chọn người giữ." done={oldDone} showStatus />
                {check(noOldPart, 'Không có linh kiện cũ', toggleNoOld, 'replace-no-old')}
                {noOldPart ? (
                  <TextInput accessibilityLabel="Lý do không có linh kiện cũ" value={noOldPartReason} onChangeText={t => { setNoOldPartReason(t); if (t.trim()) saveSoon('noOldReason', { noOldPart: true, noOldPartReason: t.trim() }); }} onBlur={() => { if (noOldPartReason.trim()) saveNowKey('noOldReason', { noOldPart: true, noOldPartReason: noOldPartReason.trim() }); }} maxLength={500} placeholder="Lý do không có linh kiện cũ" placeholderTextColor={colors.muted} style={styles.input} />
                ) : (
                  <>
                    {photoBlock('part_old', 'Ảnh linh kiện cũ đã tháo', 'Linh kiện vừa tháo ra khỏi thiết bị.')}
                    <Text style={styles.label}>Ai giữ linh kiện cũ?</Text>
                    {radio('customer_kept', 'Khách giữ')}
                    {radio('technician_took', 'Kỹ thuật viên mang đi')}
                  </>
                )}
              </View>
              <View style={styles.block}>
                <StepHeader step={2} title="Linh kiện mới" hint="Chụp nhãn, model của linh kiện mới và nhập số serial." done={newDone} showStatus />
                {photoBlock('part_new', 'Ảnh linh kiện mới', 'Nhãn, model và số serial của linh kiện mới.')}
                {check(noSerial, 'Linh kiện không có serial', toggleNoSerial, 'replace-no-serial')}
                {!noSerial ? <TextInput accessibilityLabel="Số serial linh kiện mới" value={serial} onChangeText={t => { setSerial(t); saveSoon('serial', { noSerial: false, serial: t.trim() || null }); }} onBlur={() => saveNowKey('serial', { noSerial: false, serial: serial.trim() || null })} maxLength={120} autoCapitalize="characters" placeholder="Số serial" placeholderTextColor={colors.muted} style={styles.input} /> : null}
              </View>
              <View style={styles.block}>
                <StepHeader step={3} title="Đã lắp vào thiết bị" hint="Chụp vị trí lắp kèm tem của kỹ thuật viên." done={installedDone} showStatus />
                {photoBlock('part_installed', 'Ảnh đã lắp vào thiết bị kèm tem', 'Vị trí lắp và tem của kỹ thuật viên.')}
              </View>
              {paid ? (
                <View style={styles.block}>
                  <StepHeader step={4} title="Hóa đơn mua linh kiện" hint="Chụp hóa đơn và nhập đúng số tiền trên hóa đơn." done={receiptDone} showStatus />
                  {photoBlock('part_receipt', 'Ảnh hóa đơn mua linh kiện', 'Hóa đơn thể hiện đúng giá bạn đã nhập.')}
                  <TextInput testID="replace-receipt-amount" accessibilityLabel="Số tiền trên hóa đơn" value={receiptAmount} onChangeText={t => { const v = t.replace(/\D/g, ''); setReceiptAmount(v); if (Number(v) > 0) saveSoon('receipt', { receiptAmountVnd: Number(v) }); }} onBlur={() => { if (Number(receiptAmount) > 0) saveNowKey('receipt', { receiptAmountVnd: Number(receiptAmount) }); }} keyboardType="number-pad" maxLength={9} placeholder="Số tiền trên hóa đơn (đ)" placeholderTextColor={colors.muted} style={styles.input} />
                </View>
              ) : null}
              {missing.length ? <Text style={styles.hint} testID="replace-missing">{`Còn thiếu: ${missing.join(', ')}.`}</Text> : null}
              <Pressable testID="replace-finish" accessibilityRole="button" disabled={busy || missing.length > 0} onPress={() => void finish()} style={[styles.primaryBtn, (busy || missing.length > 0) && styles.dim]}>
                <Text style={styles.primaryBtnText}>{busy ? 'Đang xử lý…' : 'Hoàn tất hồ sơ linh kiện mới'}</Text>
              </Pressable>
              <Pressable testID="replace-discard" accessibilityRole="button" disabled={busy} onPress={() => void discard()} style={[styles.outlineBtn, busy && styles.dim]}>
                <Text style={[styles.outlineBtnText, { color: colors.textSecondary }]}>Bỏ bản ghi này</Text>
              </Pressable>
            </>
          )}
          {error ? <ReadOnlyNotice tone="error">{error}</ReadOnlyNotice> : null}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  hint: { color: colors.textSecondary, fontSize: 13, lineHeight: 18 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderWidth: 1, borderColor: colors.border, borderRadius: 12, backgroundColor: colors.background, padding: 12 },
  rowCopy: { flex: 1, gap: 2 },
  rowName: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  rowMeta: { color: colors.textSecondary, fontSize: 12, lineHeight: 17 },
  outlineBtn: { minHeight: 44, borderRadius: 12, backgroundColor: colors.primarySoft, borderWidth: 1, borderColor: colors.primaryTint, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6, paddingHorizontal: 14 },
  outlineBtnText: { fontSize: 14, fontWeight: '700', color: colors.primaryStrong },
  primaryBtn: { minHeight: 48, borderRadius: 12, backgroundColor: colors.primaryStrong, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 14 },
  primaryBtnText: { fontSize: 15, fontWeight: '700', color: '#FFFFFF' },
  dim: { opacity: 0.5 },
  screen: { flex: 1, backgroundColor: colors.background },
  header: { minHeight: 56, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { flex: 1, textAlign: 'center', color: colors.text, fontSize: 18, fontWeight: '700' },
  close: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { padding: spacing.md, gap: spacing.md, paddingBottom: 48 },
  block: { gap: 10, backgroundColor: colors.surface, borderRadius: 14, borderWidth: 1, borderColor: colors.border, padding: spacing.md },
  blockTitle: { color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: '700' },
  label: { color: colors.text, fontSize: 14, lineHeight: 20, fontWeight: '600' },
  input: { minHeight: 48, borderWidth: 1, borderColor: colors.border, borderRadius: 12, paddingHorizontal: 12, color: colors.text, backgroundColor: colors.background, fontSize: 15 },
  checkRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10 },
  checkText: { flex: 1, color: colors.text, fontSize: 15, lineHeight: 21 },
  thumbs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  thumb: { width: 72, height: 72, borderRadius: 10, backgroundColor: colors.divider },
  thumbX: { position: 'absolute', top: -6, right: -6, width: 24, height: 24, borderRadius: 12, backgroundColor: colors.text, alignItems: 'center', justifyContent: 'center' },
  draft: { gap: 10 },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  iconTile: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999, backgroundColor: colors.tone.warning.bg },
  badgeText: { fontSize: 12, fontWeight: '700', color: colors.tone.warning.text },
  savingRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  actions: { flexDirection: 'row', gap: 8 },
  action: { flex: 1, minHeight: 44, borderRadius: 10, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 },
  actionText: { fontSize: 13, lineHeight: 18, fontWeight: '600', color: colors.primaryStrong },
});
