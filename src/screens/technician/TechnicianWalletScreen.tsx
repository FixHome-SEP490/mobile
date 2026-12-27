import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import CustomerSkeleton from '../../components/customer/CustomerSkeleton';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  StatusBar,
  RefreshControl,
  Modal,
  TextInput,
  ActivityIndicator,
  Alert,
  AppState,
  KeyboardAvoidingView,
  Linking,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  AlertCircle,
  AlertTriangle,
  ArrowDownToLine,
  Landmark,
  Plus,
  type LucideIcon,
} from 'lucide-react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { useLiveRefresh } from '../../hooks/useLiveRefresh';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useAuthStore } from '../../store';
import { walletApi } from '../../api/wallet.api';
import { ordersApi } from '../../api/orders.api';
import { extractApiErrorMessage } from '../../utils/input-validation';
import { useAppTheme, type Tone } from '../../constants/theme';
import { useReduceMotion } from '../../hooks/useReduceMotion';
import StatusBadge from '../../components/StatusBadge';
import type { StatusView } from './technician-status';
import { formatVnd } from '../../utils/format';
import { matchesSearch } from '../../utils/search-text';
import type { RootStackParamList } from '../../types';
import type { WalletTransaction, WalletTxType, WithdrawalRequest } from '../../types/wallet.types';
import { confirmAction } from '../../utils/confirm-action';
import {
  MIN_TOP_UP,
  MONEY_INPUT_MAX_LENGTH,
  parseMoneyText,
  createWalletController,
  initialWalletState,
  minimumWithdrawalOf,
  openWithdrawalOf,
  type WalletUiState,
} from './technician-wallet';
import { earningBreakdownLines, getWalletSummaryDisplayRows, heldReserveOf, maskAccountNumber, minimumReleasedOf, walletJobState, walletRetained, type EarningBreakdownLine } from './technician-wallet-presentation';

import { vnDateTimeString } from '../../utils/vn-time';
import BackButton from '../../components/BackButton';
import { KEYBOARD_AVOIDING_BEHAVIOR } from '../../constants/keyboard';
import PillText from '../../components/PillText';

const VN_DATETIME = { hour: '2-digit', minute: '2-digit', day: '2-digit', month: '2-digit', year: 'numeric' } as const;
const TOP_UP_PRESETS = [100_000, 200_000, 500_000, 1_000_000];

const TX_FILTERS: { value: WalletTxType | 'ALL'; label: string }[] = [
  { value: 'ALL', label: 'Tất cả' },
  { value: 'ONLINE_EARNING', label: 'Thu nhập' },
  { value: 'PLATFORM_FEE', label: 'Phí nền tảng' },
  { value: 'TOP_UP', label: 'Nạp tiền' },
  { value: 'WITHDRAW', label: 'Rút tiền' },
  { value: 'WITHDRAW_REFUND', label: 'Hoàn tiền rút' },
  { value: 'ADJUSTMENT', label: 'Điều chỉnh' },
];

const TX_TYPE_LABELS: Record<WalletTxType, string> = {
  TOP_UP: 'Nạp tiền',
  WITHDRAW: 'Rút tiền',
  WITHDRAW_REFUND: 'Hoàn tiền rút không thành công',
  ONLINE_EARNING: 'Thu nhập đơn online',
  PLATFORM_FEE: 'Phí nền tảng (đơn tiền mặt)',
  GUARANTEE_COMPENSATION: 'Bù từ khoản đảm bảo của khách',
  ADJUSTMENT: 'Điều chỉnh bởi Admin',
};

// Same words as the web technician wallet, so one person on two devices reads
// the same status.
const WITHDRAWAL_STATUS_VIEW: Record<WithdrawalRequest['status'], StatusView> = {
  // Only a request made before automatic payouts can still be waiting.
  PENDING: { label: 'Chờ xử lý', tone: 'warning', icon: 'Clock' },
  PROCESSING: { label: 'Đang chuyển tiền', tone: 'info', icon: 'Clock' },
  SUCCESS: { label: 'Đã chi tiền', tone: 'success', icon: 'CheckCircle2' },
  REJECTED: { label: 'Đã từ chối', tone: 'danger', icon: 'XCircle' },
  FAILED: { label: 'Chuyển thất bại', tone: 'danger', icon: 'AlertTriangle' },
};

export default function TechnicianWalletScreen({ route }: { route?: { name: string } }) {
  const { colors, isDark } = useAppTheme();
  const styles = getStyles(colors);
  const reduceMotion = useReduceMotion();
  const navigation = useNavigation<NativeStackNavigationProp<RootStackParamList>>();
  const insets = useSafeAreaInsets();
  const isTab = route?.name === 'Wallet';
  const { user } = useAuthStore();

  const [state, setState] = useState<WalletUiState>(initialWalletState);
  const focusAliveRef = useRef(false);
  const controllerRef = useRef<ReturnType<typeof createWalletController> | null>(null);
  const technicianId = user?.id ?? null;

  useEffect(() => {
    controllerRef.current = createWalletController(
      {
        getTechnicianId: () => technicianId,
        isFocused: () => focusAliveRef.current,
        getWallet: () => walletApi.getMyWallet(),
        getTransactions: (page, type) =>
          walletApi.getMyTransactions({ page, limit: 15, type }),
        getWithdrawals: (page) => walletApi.getMyWithdrawals({ page, limit: 15 }),
        topUp: (amount) => walletApi.topUp(amount),
        getBankAccount: () => walletApi.getMyBankAccount(),
        listBanks: () => walletApi.listBanks(),
        saveBankAccount: (dto) => walletApi.saveMyBankAccount(dto),
        requestWithdrawal: (amount) => walletApi.requestWithdrawal(amount),
        openExternalUrl: (url) => Linking.openURL(url),
        onAccessDenied: () => {
          Alert.alert('Phiên đăng nhập hết hạn', 'Vui lòng đăng nhập lại.');
          navigation.navigate('Auth');
        },
      },
      setState,
    );
    return () => {
      controllerRef.current = null;
    };
  }, [technicianId, navigation]);

  useFocusEffect(
    useCallback(() => {
      focusAliveRef.current = true;
      void controllerRef.current?.focus();
      return () => {
        focusAliveRef.current = false;
      };
    }, []),
  );

  // VNPay top-up return is not proof of payment: when the app comes back to the
  // foreground, refresh the authoritative wallet balance instead of trusting the redirect.
  useEffect(() => {
    if (!state.topUpPending) return;
    const subscription = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active' && focusAliveRef.current) {
        void controllerRef.current?.reconcileTopUp();
      }
    });
    return () => subscription.remove();
  }, [state.topUpPending]);

  const [activeTab, setActiveTab] = useState<'transactions' | 'withdrawals'>('transactions');
  // Breakdown of one online earning: the order's invoice is the source of what was deducted.
  const [earning, setEarning] = useState<{ tx: WalletTransaction; invoice: Record<string, number> | null; error: string | null } | null>(null);
  const openEarning = async (tx: WalletTransaction) => {
    setEarning({ tx, invoice: null, error: null });
    try {
      const invoice = await ordersApi.getInvoice(String(tx.referenceId)) as Record<string, number> | null;
      setEarning((cur) => (cur?.tx.id === tx.id ? { tx, invoice, error: invoice ? null : 'Chưa có hóa đơn của đơn này.' } : cur));
    } catch (err) {
      setEarning((cur) => (cur?.tx.id === tx.id ? { tx, invoice: null, error: extractApiErrorMessage(err, 'Không tải được chi tiết khoản thu nhập.') } : cur));
    }
  };
  const [topUpVisible, setTopUpVisible] = useState(false);
  const [topUpAmount, setTopUpAmount] = useState('');
  const [withdrawVisible, setWithdrawVisible] = useState(false);
  const [withdrawAmount, setWithdrawAmount] = useState('');

  const [bankVisible, setBankVisible] = useState(false);
  /** Set when the account form was opened on the way to withdrawing. */
  const [bankForWithdraw, setBankForWithdraw] = useState(false);
  const [bankBin, setBankBin] = useState('');
  const [bankSearch, setBankSearch] = useState('');
  /** The list is only open while choosing; once a bank is picked it folds away. */
  const [bankListOpen, setBankListOpen] = useState(false);
  const [accountNumber, setAccountNumber] = useState('');
  const [accountName, setAccountName] = useState('');

  const summary = state.summary;
  const openWithdrawal = openWithdrawalOf(state);
  const minimumWithdrawal = minimumWithdrawalOf(summary);
  const canWithdraw =
    !!summary && !openWithdrawal && summary.withdrawableBalance >= minimumWithdrawal;
  // SM-07: cooperation first, the job minimum second.
  const jobState = summary ? walletJobState(summary) : null;
  const retained = summary ? walletRetained(summary) : 0;
  const summaryMetrics = summary ? getWalletSummaryDisplayRows(summary) : [];

  const selectedBank = state.banks.find((b) => b.bin === bankBin) ?? null;
  // M7: accents and case ignored ("a chau" finds "Á Châu"), on the short name, code and full name.
  const visibleBanks = useMemo(
    () => state.banks.filter((b) => matchesSearch(bankSearch, b.shortName, b.code, b.name)),
    [bankSearch, state.banks],
  );
  // M4: a greyed-out "Rút tiền" always says why.
  const withdrawBlockedReason = !summary || canWithdraw ? null
    : openWithdrawal ? 'Đang có lệnh rút tiền chưa xong.'
      : summary.withdrawableBalance <= 0 ? 'Chưa có số tiền rút được.'
        : `Số tiền rút được ${formatVnd(summary.withdrawableBalance)} chưa đạt mức rút tối thiểu ${formatVnd(minimumWithdrawal)}.`;

  const onRefresh = () => {
    void controllerRef.current?.refreshAll();
  };

  // #397: the amount is read strictly and confirmed with its formatted value before anything is sent.
  const submitTopUp = () => {
    const amount = parseMoneyText(topUpAmount);
    if (!controllerRef.current?.checkTopUp(amount)) return;
    confirmAction({
      title: 'Xác nhận nạp tiền',
      message: `Nạp ${formatVnd(amount)} vào ví qua VNPay?`,
      confirmLabel: 'Nạp tiền',
      onConfirm: () => {
        void controllerRef.current?.startTopUp(amount).then((ok) => {
          if (ok) {
            setTopUpVisible(false);
            setTopUpAmount('');
          }
        });
      },
    });
  };

  const openBankForm = (forWithdraw: boolean) => {
    setBankForWithdraw(forWithdraw);
    setBankBin(state.bankAccount?.bankBin ?? '');
    setAccountNumber(state.bankAccount?.accountNumber ?? '');
    setAccountName(state.bankAccount?.accountName ?? '');
    setBankSearch('');
    // Nothing chosen yet: start with the list open. Editing a saved account:
    // start folded on the bank already chosen.
    setBankListOpen(!state.bankAccount?.bankBin);
    setBankVisible(true);
    void controllerRef.current?.loadBanks();
  };

  const chooseBank = (bin: string) => {
    setBankBin(bin);
    setBankSearch('');
    setBankListOpen(false);
  };

  const openWithdraw = () => {
    if (!canWithdraw) return;
    if (!state.bankAccount) {
      openBankForm(true);
      return;
    }
    openWithdrawForm();
  };

  /** Each opening of the withdrawal form is one attempt: a confirmation queued twice by a quick double tap sends once. */
  const withdrawAttemptRef = useRef(0);
  const sentAttemptRef = useRef<number | null>(null);
  const openWithdrawForm = () => {
    withdrawAttemptRef.current += 1;
    controllerRef.current?.clearWithdrawError();
    setWithdrawAmount('');
    setWithdrawVisible(true);
  };

  const submitBank = async () => {
    const ok = await controllerRef.current?.submitBankAccount({
      bankBin,
      accountNumber,
      accountName,
    });
    if (!ok) return;
    setBankVisible(false);
    // They came here on the way to withdrawing: carry on to where they meant to go.
    if (bankForWithdraw) openWithdrawForm();
  };

  // #397: strict amount, then a confirmation with the formatted amount and the account; nothing is sent on the first tap.
  const submitWithdraw = () => {
    const amount = parseMoneyText(withdrawAmount);
    if (!controllerRef.current?.checkWithdrawal(amount)) return;
    const account = state.bankAccount ? `${state.bankAccount.bankName} · ${maskAccountNumber(state.bankAccount.accountNumber)}` : 'tài khoản đã khai báo';
    const attempt = withdrawAttemptRef.current;
    confirmAction({
      title: 'Xác nhận rút tiền',
      message: `Rút ${formatVnd(amount)} về ${account}? Tiền được chuyển ngay, không hoàn tác được.`,
      confirmLabel: 'Rút tiền',
      onConfirm: () => { void sendWithdraw(amount, attempt); },
    });
  };

  const sendWithdraw = async (amount: number, attempt: number) => {
    // A second confirmation of the same form after the money already went out must not send again.
    if (sentAttemptRef.current === attempt) return;
    sentAttemptRef.current = attempt;
    const result = await controllerRef.current?.submitWithdrawal(amount);
    // Nothing was sent or the server refused: the same form may try again.
    if (!result) { if (sentAttemptRef.current === attempt) sentAttemptRef.current = null; return; }
    setWithdrawVisible(false);
    setWithdrawAmount('');
    // No approval step: the answer is the payout itself.
    const title =
      result.status === 'SUCCESS'
        ? 'Đã chuyển tiền'
        : result.status === 'FAILED'
          ? 'Chuyển tiền không thành công'
          : 'Đang chuyển tiền';
    const detail =
      result.status === 'SUCCESS' && result.payoutBankReference
        ? `\nMã giao dịch ngân hàng: ${result.payoutBankReference}`
        : result.status === 'FAILED' && result.failureReason
          ? `\nLý do: ${result.failureReason}`
          : '';
    Alert.alert(title, `${result.message}${detail}`);
  };

  const balanceNegative = !!summary && summary.balance < 0;

  // PO 18/10/2026: a top-up, a payout or a settlement shows on the balance without pulling to refresh.
  useLiveRefresh(['wallet:updated'], () => { void controllerRef.current?.refreshAll(); }, undefined, { pollMs: 60_000 });

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <StatusBar barStyle={isDark ? 'light-content' : 'dark-content'} />

      <View style={styles.header}>
        <BackButton onPress={() => isTab ? (navigation as unknown as { navigate: (name: string) => void }).navigate('Home') : navigation.goBack()} />
        <View style={styles.headerTitleGroup}>
          <Text style={styles.headerEyebrow}>Ví của tôi</Text>
          <Text style={styles.headerTitle} accessibilityRole="header">Ví rõ từng khoản</Text>
        </View>
        <View style={styles.backBtn} />
      </View>

      <ScrollView
        contentContainerStyle={[styles.scrollContent, { paddingBottom: (isTab ? 96 : 40) + insets.bottom }]}
        showsVerticalScrollIndicator={false}
        refreshControl={<RefreshControl refreshing={state.refreshing} onRefresh={onRefresh} />}
      >
        {state.loading ? (
          <View style={styles.centerBlock}>
            <Text style={styles.mutedText}>Đang tải…</Text>
            <CustomerSkeleton variant="orderDetail" />
          </View>
        ) : state.error ? (
          <View style={styles.centerBlock}>
            <AlertTriangle size={40} color={colors.error} strokeWidth={1.5} />
            <Text style={styles.errorText}>{state.error}</Text>
            <TouchableOpacity style={styles.textBtn} onPress={onRefresh} accessibilityRole="button" accessibilityLabel="Thử tải lại thông tin ví">
              <Text style={styles.textBtnLabel}>Thử lại</Text>
            </TouchableOpacity>
          </View>
        ) : summary ? (
          <>
            <View style={styles.heroCard}>
              <View style={styles.heroCaptionRow}>
                <Landmark size={20} color="#FFFFFF" strokeWidth={1.75} />
                <Text style={styles.heroCaption}>Số dư ví</Text>
              </View>
              <Text
                style={[styles.heroBalance, balanceNegative && { color: '#FECACA' }]}
                accessibilityLabel={`Số dư ví: ${formatVnd(summary.balance)}`}
              >
                {formatVnd(summary.balance)}
              </Text>
              <StatusBadge
                view={
                  jobState === 'exited'
                    ? { label: 'Đã dừng hợp tác', tone: 'neutral', icon: 'Minus' }
                    : jobState === 'eligible'
                    ? { label: 'Đủ điều kiện nhận việc', tone: 'success', icon: 'CheckCircle2' }
                    : { label: 'Dưới mức tối thiểu', tone: 'danger', icon: 'AlertTriangle' }
                }
              />
              {jobState !== 'exited' ? (
                <Text style={styles.heroMinBalance}>Mức tối thiểu để nhận việc: {formatVnd(summary.minimumBalance)}</Text>
              ) : minimumReleasedOf(summary) ? (
                <Text testID="wallet-minimum-released" style={styles.heroMinBalance}>
                  {summary.obligationsClearedAt ? `Đã thanh lý lúc ${vnDateTimeString(summary.obligationsClearedAt)}. ` : ''}Dừng hợp tác đã có hiệu lực, bạn rút được cả số dư khả dụng.
                </Text>
              ) : (
                <Text testID="wallet-retained-why" style={styles.heroMinBalance}>
                  {`Có thể rút ${formatVnd(summary.withdrawableBalance)}. `}{retained > 0
                    ? `Giữ lại ${formatVnd(retained)} tới khi đơn, bảo hành và yêu cầu bảo hành cũ kết thúc. Đây vẫn là tiền của bạn.`
                    : 'Đơn, bảo hành và yêu cầu bảo hành cũ vẫn tiếp tục tới khi kết thúc.'}
                </Text>
              )}
            </View>
            <View style={styles.heroActions}>
                <TouchableOpacity
                  style={[styles.primaryBtn, styles.flex1]}
                  onPress={() => setTopUpVisible(true)}
                  accessibilityRole="button"
                  accessibilityLabel="Mở nạp tiền qua VNPay"
                >
                  <Plus size={18} color={colors.surface} strokeWidth={2} />
                  <Text style={styles.primaryBtnText}>Nạp tiền</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.secondaryBtn, styles.flex1, !canWithdraw && styles.disabled]}
                  disabled={!canWithdraw}
                  onPress={openWithdraw}
                  accessibilityRole="button"
                  accessibilityLabel="Rút tiền"
                  accessibilityState={{ disabled: !canWithdraw }}
                >
                  <ArrowDownToLine size={18} color={colors.primaryStrong} strokeWidth={2} />
                  <Text style={styles.secondaryBtnText}>Rút tiền</Text>
                </TouchableOpacity>
            </View>
            {withdrawBlockedReason ? (
              <Text testID="wallet-withdraw-blocked" style={styles.bodySmall}>
                {withdrawBlockedReason}{!state.bankAccount ? ' Hãy khai báo tài khoản nhận tiền trước.' : ''}
              </Text>
            ) : null}

            {jobState === 'exited' && !minimumReleasedOf(summary) ? (
              <TouchableOpacity testID="wallet-obligations-link" style={styles.textBtn} accessibilityRole="button" onPress={() => navigation.navigate('TechnicianCooperation')}>
                <Text style={styles.textBtnLabel}>Xem nghĩa vụ còn lại</Text>
              </TouchableOpacity>
            ) : null}

            {jobState === 'below' && !balanceNegative && (
              <Banner
                styles={styles}
                tone={colors.tone.warning}
                Icon={AlertTriangle}
                text="Số dư dưới mức tối thiểu, bạn sẽ không nhận được việc mới. Hãy nạp thêm tiền vào ví."
              />
            )}
            {balanceNegative && (
              <Banner
                styles={styles}
                tone={colors.tone.danger}
                Icon={AlertCircle}
                text="Ví đang âm (công nợ với nền tảng từ đơn tiền mặt). Vui lòng nạp tiền để thanh toán công nợ."
              />
            )}
            {state.topUpPending && (
              <Banner
                styles={styles}
                tone={colors.tone.info}
                busy
                text="Đang chờ xác nhận thanh toán VNPay. Mở lại ứng dụng để cập nhật số dư."
              />
            )}
            {openWithdrawal === 'PROCESSING' && (
              <Banner
                styles={styles}
                tone={colors.tone.info}
                busy
                text="Ngân hàng đang xử lý lệnh chuyển, bạn sẽ nhận thông báo khi tiền về."
              />
            )}

            <View style={styles.statGrid}>
              {[summaryMetrics.slice(0, 2), summaryMetrics.slice(2, 4), summaryMetrics.slice(4)].filter((row) => row.length > 0).map((row, index) => (
                <View key={index} style={styles.statRow}>
                  {row.map((metric) => {
                    const value = metric.value === undefined ? 'Chưa xác định' : formatVnd(metric.value);
                    return (
                      <View
                        key={metric.key}
                        style={styles.statCard}
                        accessible
                        accessibilityLabel={`${metric.label}: ${value}`}
                      >
                        <Text style={styles.caption}>{metric.label}</Text>
                        <Text style={styles.statValue}>{value}</Text>
                      </View>
                    );
                  })}
                </View>
              ))}
            </View>
            <Text style={styles.bodySmall}>Khoản đang chuyển đã được trừ khỏi số dư ví.</Text>
            {heldReserveOf(summary) > 0 && (
              <View testID="wallet-security-hold">
                <Text style={styles.bodySmall}>
                  Khoản bảo đảm vẫn là tiền của bạn trong ví, chỉ tạm thời chưa rút được. FixHome trả lại khi đơn và bảo hành cũ đã xong.
                </Text>
                <TouchableOpacity style={styles.textBtn} testID="wallet-security-hold-link" accessibilityRole="button" onPress={() => navigation.navigate('TechnicianCooperation')}>
                  <Text style={styles.textBtnLabel}>Xem vì sao đang giữ</Text>
                </TouchableOpacity>
              </View>
            )}

            {/* Receiving bank account */}
            <View style={styles.bankCard}>
              <View style={styles.iconTile}>
                <Landmark size={20} color={colors.primaryStrong} strokeWidth={1.75} />
              </View>
              <View style={styles.flex1}>
                {state.bankAccount ? (
                  <>
                    <Text style={styles.caption}>Tài khoản nhận tiền rút</Text>
                    <Text style={styles.rowTitle}>
                      {state.bankAccount.bankName} · {maskAccountNumber(state.bankAccount.accountNumber)}
                    </Text>
                    <Text style={styles.bodySmall}>{state.bankAccount.accountName}</Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.rowTitle}>Chưa khai báo tài khoản nhận tiền</Text>
                    <Text style={styles.bodySmall}>Tên chủ tài khoản phải trùng tên đã xác minh danh tính.</Text>
                  </>
                )}
              </View>
              <TouchableOpacity
                style={styles.textBtn}
                onPress={() => openBankForm(false)}
                accessibilityRole="button"
                accessibilityLabel={state.bankAccount ? 'Đổi tài khoản nhận tiền' : 'Khai báo tài khoản nhận tiền'}
              >
                <Text style={styles.textBtnLabel}>{state.bankAccount ? 'Đổi' : 'Khai báo'}</Text>
              </TouchableOpacity>
            </View>

            <View style={styles.segment}>
              {(['transactions', 'withdrawals'] as const).map((tab) => {
                const active = activeTab === tab;
                return (
                  <TouchableOpacity
                    key={tab}
                    style={[styles.segmentBtn, active && styles.segmentBtnActive]}
                    onPress={() => setActiveTab(tab)}
                    accessibilityRole="button"
                    accessibilityLabel={tab === 'transactions' ? 'Xem biến động số dư' : 'Xem lịch sử rút tiền'}
                    accessibilityState={{ selected: active }}
                  >
                    <Text style={[styles.segmentText, active && styles.segmentTextActive]}>
                      {tab === 'transactions' ? 'Biến động số dư' : 'Lịch sử rút tiền'}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>

            {activeTab === 'transactions' ? (
              <>
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  style={styles.filterScroll}
                  contentContainerStyle={styles.filterRow}
                >
                  {TX_FILTERS.map((f) => {
                    const active = state.txFilter === f.value;
                    return (
                      <TouchableOpacity
                        key={f.value}
                        style={[styles.filterChip, active && styles.filterChipActive]}
                        onPress={() => controllerRef.current?.setTxFilter(f.value)}
                        accessibilityRole="button"
                        accessibilityLabel={`Lọc giao dịch: ${f.label}`}
                        accessibilityState={{ selected: active }}
                      >
                        <PillText style={[styles.filterChipText, active && styles.filterChipTextActive]}>{f.label}</PillText>
                      </TouchableOpacity>
                    );
                  })}
                </ScrollView>

                {state.transactionsLoading ? (
                  <ActivityIndicator color={colors.primaryStrong} style={styles.listSpinner} />
                ) : state.transactionsError ? (
                  <ListRetry styles={styles} testID="wallet-tx-error" message={state.transactionsError} onRetry={() => controllerRef.current?.loadTransactions(state.transactionsPage || 1)} />
                ) : state.transactions.length === 0 ? (
                  <Text style={styles.emptyText}>Chưa có giao dịch nào.</Text>
                ) : (
                  state.transactions.map((tx: WalletTransaction) => {
                    const isCredit = tx.balanceAfter >= tx.balanceBefore;
                    const hasDetail = tx.type === 'ONLINE_EARNING' && tx.referenceType === 'SERVICE_ORDER' && !!tx.referenceId;
                    // The technician's part of a customer's guarantee opens the order it was decided on.
                    const guaranteeOrder = tx.referenceType === 'BOOKING_GUARANTEE' && tx.link?.serviceOrderId ? tx.link : null;
                    return (
                      <TouchableOpacity
                        key={tx.id}
                        style={styles.txRow}
                        disabled={!hasDetail && !guaranteeOrder}
                        onPress={() => guaranteeOrder ? navigation.navigate('TechnicianOrderDetail', { serviceOrderId: guaranteeOrder.serviceOrderId! }) : void openEarning(tx)}
                        accessibilityRole={hasDetail || guaranteeOrder ? 'button' : undefined}
                        accessibilityHint={hasDetail ? 'Xem chi tiết khoản thu nhập' : guaranteeOrder ? 'Mở đơn liên quan' : undefined}
                        accessible
                        accessibilityLabel={`${TX_TYPE_LABELS[String(tx.type).toUpperCase() as WalletTxType] ?? 'Giao dịch khác'}, ${isCredit ? 'cộng' : 'trừ'} ${formatVnd(tx.amount)}, ${vnDateTimeString(tx.createdAt, VN_DATETIME)}`}
                      >
                        <View style={styles.flex1}>
                          <Text style={styles.rowTitle}>{TX_TYPE_LABELS[String(tx.type).toUpperCase() as WalletTxType] ?? 'Giao dịch khác'}</Text>
                          {!!tx.description && <Text style={styles.bodySmall}>{tx.description}</Text>}
                          {guaranteeOrder?.serviceOrderCode ? <Text style={styles.bodySmall}>Đơn #{guaranteeOrder.serviceOrderCode} ›</Text> : null}
                          {guaranteeOrder?.guaranteeReason ? <Text style={styles.bodySmall}>Lý do: {guaranteeOrder.guaranteeReason}</Text> : null}
                          <Text style={styles.caption}>{vnDateTimeString(tx.createdAt, VN_DATETIME)}</Text>
                        </View>
                        <Text
                          style={[styles.txAmount, { color: isCredit ? colors.tone.success.text : colors.error }]}
                          accessibilityLabel={`${isCredit ? 'Cộng' : 'Trừ'} ${formatVnd(tx.amount)}`}
                        >
                          {isCredit ? '+' : '-'}{formatVnd(tx.amount)}
                        </Text>
                      </TouchableOpacity>
                    );
                  })
                )}
                {state.transactionsTotal > 15 && (
                  <View style={styles.pagerRow}>
                    <TouchableOpacity
                      disabled={state.transactionsPage <= 1}
                      onPress={() => controllerRef.current?.loadTransactions(state.transactionsPage - 1)}
                      style={styles.textBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Trang trước"
                    >
                      <Text style={[styles.textBtnLabel, state.transactionsPage <= 1 && styles.pagerTextDisabled]}>Trước</Text>
                    </TouchableOpacity>
                    <Text style={styles.bodySmall}>Trang {state.transactionsPage}</Text>
                    <TouchableOpacity
                      disabled={state.transactionsPage * 15 >= state.transactionsTotal}
                      onPress={() => controllerRef.current?.loadTransactions(state.transactionsPage + 1)}
                      style={styles.textBtn}
                      accessibilityRole="button"
                      accessibilityLabel="Trang sau"
                    >
                      <Text
                        style={[
                          styles.textBtnLabel,
                          state.transactionsPage * 15 >= state.transactionsTotal && styles.pagerTextDisabled,
                        ]}
                      >
                        Sau
                      </Text>
                    </TouchableOpacity>
                  </View>
                )}
              </>
            ) : state.withdrawalsLoading ? (
              <ActivityIndicator color={colors.primaryStrong} style={styles.listSpinner} />
            ) : state.withdrawalsError ? (
              <ListRetry styles={styles} testID="wallet-withdrawals-error" message={state.withdrawalsError} onRetry={() => controllerRef.current?.loadWithdrawals(state.withdrawalsPage || 1)} />
            ) : state.withdrawals.length === 0 ? (
              <Text style={styles.emptyText}>Chưa có yêu cầu rút tiền nào.</Text>
            ) : (
              state.withdrawals.map((w: WithdrawalRequest) => (
                <View
                  key={w.id}
                  style={styles.txRow}
                  accessible
                  accessibilityLabel={`Rút ${formatVnd(w.amount)}, ${w.bankName}, tài khoản ${maskAccountNumber(w.bankAccountNumber)}`}
                >
                  <View style={styles.flex1}>
                    <Text
                      style={styles.rowTitle}
                      accessibilityLabel={`${w.bankName}, tài khoản ${maskAccountNumber(w.bankAccountNumber)}`}
                    >
                      {w.bankName} · {maskAccountNumber(w.bankAccountNumber)}
                    </Text>
                    <Text style={styles.bodySmall}>{w.bankAccountName}</Text>
                    <Text style={styles.caption}>{vnDateTimeString(w.requestedAt, VN_DATETIME)}</Text>
                    {w.status === 'REJECTED' && !!w.rejectReason && (
                      <Text style={styles.reasonText}>Lý do từ chối: {w.rejectReason}</Text>
                    )}
                    {w.status === 'FAILED' && (
                      <Text style={styles.reasonText}>
                        Không chuyển được{w.failureReason ? `: ${w.failureReason}` : ''}. Tiền đã được hoàn lại vào ví.
                      </Text>
                    )}
                    {w.status === 'SUCCESS' && !!w.payoutBankReference && (
                      <Text style={styles.bodySmall}>Mã giao dịch ngân hàng: {w.payoutBankReference}</Text>
                    )}
                    {w.status === 'PROCESSING' && (
                      <Text style={styles.bodySmall}>Ngân hàng đang xử lý lệnh chuyển.</Text>
                    )}
                  </View>
                  <View style={styles.amountCol}>
                    <Text style={styles.txAmount}>{formatVnd(w.amount)}</Text>
                    <StatusBadge
                      view={
                        WITHDRAWAL_STATUS_VIEW[w.status] ?? {
                          label: 'Trạng thái chưa xác định',
                          tone: 'neutral',
                          icon: 'HelpCircle',
                        }
                      }
                    />
                  </View>
                </View>
              ))
            )}
          </>
        ) : null}
      </ScrollView>

      {/* Chi tiết thu nhập */}
      <FormModal styles={styles} visible={!!earning} title="Chi tiết thu nhập" reduceMotion={reduceMotion} onClose={() => setEarning(null)}>
        {earning ? <EarningBreakdown styles={styles} tx={earning.tx} invoice={earning.invoice} error={earning.error} onClose={() => setEarning(null)} /> : null}
      </FormModal>

      {/* Nạp tiền */}
      <FormModal
        styles={styles}
        visible={topUpVisible}
        title="Nạp tiền vào ví"
        reduceMotion={reduceMotion}
        onClose={() => { setTopUpVisible(false); setTopUpAmount(''); }}
      >
        <View style={styles.presetRow}>
          {TOP_UP_PRESETS.map((p) => (
            <TouchableOpacity
              key={p}
              style={[styles.presetChip, topUpAmount === String(p) && styles.presetChipActive]}
              onPress={() => setTopUpAmount(String(p))}
              accessibilityRole="button"
              accessibilityLabel={`Nạp ${formatVnd(p)}`}
              accessibilityState={{ selected: topUpAmount === String(p) }}
            >
              <PillText style={[styles.presetChipText, topUpAmount === String(p) && styles.presetChipTextActive]}>
                {formatVnd(p)}
              </PillText>
            </TouchableOpacity>
          ))}
        </View>
        <Text style={styles.fieldLabel}>Số tiền khác</Text>
        <TextInput
          value={topUpAmount}
          onChangeText={setTopUpAmount}
          keyboardType="numeric"
          maxLength={MONEY_INPUT_MAX_LENGTH}
          placeholder={`Tối thiểu ${formatVnd(MIN_TOP_UP)}`}
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel="Số tiền nạp"
          style={styles.input}
        />
        {!!state.topUpError && <Text style={styles.modalError} accessibilityRole="alert">{state.topUpError}</Text>}
        <View style={styles.modalActions}>
          <TouchableOpacity
            style={[styles.secondaryBtn, styles.flex1]}
            onPress={() => { setTopUpVisible(false); setTopUpAmount(''); }}
            disabled={state.topUpBusy}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryBtnText}>Hủy</Text>
          </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.primaryBtn, styles.flex1, state.topUpBusy && styles.disabled]}
                  onPress={submitTopUp}
                  disabled={state.topUpBusy}
                  accessibilityRole="button"
                  accessibilityLabel="Xác nhận nạp tiền qua VNPay"
                >
            {state.topUpBusy ? (
              <ActivityIndicator size="small" color={colors.surface} />
            ) : (
              <Text style={styles.primaryBtnText}>Nạp tiền</Text>
            )}
          </TouchableOpacity>
        </View>
      </FormModal>

      {/* Rút tiền */}
      <FormModal
        styles={styles}
        visible={withdrawVisible}
        title="Rút tiền về ngân hàng"
        reduceMotion={reduceMotion}
        onClose={() => setWithdrawVisible(false)}
      >
        <Text style={styles.bodySmall}>Có thể rút: {formatVnd(summary?.withdrawableBalance ?? 0)}</Text>
        <Text style={styles.fieldLabel}>Số tiền rút</Text>
        <TextInput
          value={withdrawAmount}
          onChangeText={setWithdrawAmount}
          keyboardType="numeric"
          maxLength={MONEY_INPUT_MAX_LENGTH}

          placeholder={`Tối thiểu ${formatVnd(minimumWithdrawal)}`}
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel="Số tiền rút"
          style={styles.input}
        />
        {state.bankAccount && (
          <View style={styles.destinationBox}>
            <View style={styles.flex1}>
              <Text style={styles.caption}>Chuyển về tài khoản</Text>
              <Text style={styles.rowTitle}>
                {state.bankAccount.bankName} · {state.bankAccount.accountNumber}
              </Text>
              <Text style={styles.bodySmall}>{state.bankAccount.accountName}</Text>
            </View>
            <TouchableOpacity
              style={styles.textBtn}
              onPress={() => { setWithdrawVisible(false); openBankForm(false); }}
              accessibilityRole="button"
              accessibilityLabel="Đổi tài khoản nhận tiền"
            >
              <Text style={styles.textBtnLabel}>Đổi</Text>
            </TouchableOpacity>
          </View>
        )}
        <Text style={styles.hintText}>
          Tiền được chuyển ngay về tài khoản trên, không cần chờ duyệt. Nếu chuyển không thành công, tiền được hoàn lại vào ví.
        </Text>
        {!!state.withdrawError && <Text style={styles.modalError} accessibilityRole="alert">{state.withdrawError}</Text>}
        <View style={styles.modalActions}>
          <TouchableOpacity
            style={[styles.secondaryBtn, styles.flex1]}
            onPress={() => setWithdrawVisible(false)}
            disabled={state.withdrawBusy}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryBtnText}>Hủy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.primaryBtn, styles.flex1, state.withdrawBusy && styles.disabled]}
            onPress={submitWithdraw}
            disabled={state.withdrawBusy}
            accessibilityRole="button"
            accessibilityLabel="Xác nhận rút tiền về tài khoản đã khai báo"
          >
            {state.withdrawBusy ? (
              <ActivityIndicator size="small" color={colors.surface} />
            ) : (
              <Text style={styles.primaryBtnText}>Rút tiền ngay</Text>
            )}
          </TouchableOpacity>
        </View>
      </FormModal>

      {/* Tài khoản nhận tiền */}
      <FormModal
        styles={styles}
        visible={bankVisible}
        title="Tài khoản nhận tiền rút"
        reduceMotion={reduceMotion}
        onClose={() => setBankVisible(false)}
      >
        {bankForWithdraw && (
          <Text style={styles.hintText}>
            Bạn cần khai báo tài khoản nhận tiền trước khi rút. Khai một lần, lần sau hệ thống điền sẵn.
          </Text>
        )}

        <Text style={styles.fieldLabel}>Ngân hàng</Text>
        {bankListOpen || !selectedBank ? (
          <>
            <TextInput
              value={bankSearch}
              onChangeText={setBankSearch}
              placeholder="Tìm ngân hàng (VD: Vietcombank, MB)"
              placeholderTextColor={colors.textSecondary}
              accessibilityLabel="Tìm ngân hàng"
              style={styles.input}
            />
            <ScrollView style={styles.bankList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
              {state.banks.length === 0 && state.banksError ? (
                <ListRetry styles={styles} testID="wallet-banks-error" message={state.banksError} onRetry={() => controllerRef.current?.loadBanks()} />
              ) : state.banks.length === 0 ? (
                <ActivityIndicator color={colors.primaryStrong} style={styles.listSpinner} />
              ) : visibleBanks.length === 0 ? (
                <Text style={[styles.bodySmall, styles.pad12]}>Không tìm thấy ngân hàng phù hợp.</Text>
              ) : (
                visibleBanks.map((b) => (
                  <TouchableOpacity
                    key={b.bin}
                    style={[styles.bankOption, bankBin === b.bin && styles.bankOptionActive]}
                    onPress={() => chooseBank(b.bin)}
                    accessibilityRole="button"
                    accessibilityLabel={`Chọn ngân hàng ${b.shortName}`}
                    accessibilityState={{ selected: bankBin === b.bin }}
                  >
                    <Text style={[styles.rowTitle, bankBin === b.bin && { color: colors.primaryStrong }]}>
                      {b.shortName}
                    </Text>
                    <Text style={styles.bodySmall} numberOfLines={1}>{b.name}</Text>
                  </TouchableOpacity>
                ))
              )}
            </ScrollView>
          </>
        ) : (
          // Chosen: one row with the bank and a way back into the list.
          <TouchableOpacity
            style={styles.selectedBank}
            onPress={() => setBankListOpen(true)}
            accessibilityRole="button"
            accessibilityLabel={`Ngân hàng đã chọn: ${selectedBank.shortName}. Bấm để đổi`}
          >
            <View style={styles.flex1}>
              <Text style={styles.rowTitle}>{selectedBank.shortName}</Text>
              <Text style={styles.bodySmall} numberOfLines={1}>{selectedBank.name}</Text>
            </View>
            <Text style={styles.textBtnLabel}>Đổi</Text>
          </TouchableOpacity>
        )}

        <Text style={styles.fieldLabel}>Số tài khoản</Text>
        <TextInput
          value={accountNumber}
          onChangeText={setAccountNumber}
          keyboardType="number-pad"
          maxLength={19}
          placeholder="Nhập số tài khoản"
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel="Số tài khoản"
          style={styles.input}
        />
        <Text style={styles.fieldLabel}>Tên chủ tài khoản</Text>
        <TextInput
          value={accountName}
          onChangeText={setAccountName}
          autoCapitalize="characters"
          maxLength={128}
          placeholder="Nhập tên chủ tài khoản"
          placeholderTextColor={colors.textSecondary}
          accessibilityLabel="Tên chủ tài khoản"
          style={styles.input}
        />
        <Text style={styles.hintText}>
          Phải trùng họ tên đã xác minh danh tính. Gõ có dấu hay không dấu đều được.
        </Text>
        {!!state.bankError && <Text style={styles.modalError} accessibilityRole="alert">{state.bankError}</Text>}
        <View style={styles.modalActions}>
          <TouchableOpacity
            style={[styles.secondaryBtn, styles.flex1]}
            onPress={() => setBankVisible(false)}
            disabled={state.bankBusy}
            accessibilityRole="button"
          >
            <Text style={styles.secondaryBtnText}>Hủy</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={[styles.primaryBtn, styles.flex1, state.bankBusy && styles.disabled]}
            onPress={submitBank}
            disabled={state.bankBusy}
            accessibilityRole="button"
          >
            {state.bankBusy ? (
              <ActivityIndicator size="small" color={colors.surface} />
            ) : (
              <Text style={styles.primaryBtnText}>Lưu tài khoản</Text>
            )}
          </TouchableOpacity>
        </View>
      </FormModal>
    </SafeAreaView>
  );
}

type WalletStyles = ReturnType<typeof getStyles>;

function Banner({ styles, tone, Icon, busy, text }: {
  styles: WalletStyles;
  tone: Tone;
  Icon?: LucideIcon;
  busy?: boolean;
  text: string;
}) {
  return (
    <View style={[styles.banner, { backgroundColor: tone.bg }]} accessibilityRole="alert">
      {busy ? <ActivityIndicator size="small" color={tone.fg} /> : Icon ? <Icon size={18} color={tone.fg} strokeWidth={1.75} /> : null}
      <Text style={[styles.bannerText, { color: tone.text }]}>{text}</Text>
    </View>
  );
}

/** A list that could not be read says so and offers a retry, instead of looking like an empty history. */
function ListRetry({ styles, message, onRetry, testID }: { styles: WalletStyles; message: string; onRetry: () => void; testID: string }) {
  return (
    <View testID={testID}>
      <Text style={styles.emptyText} accessibilityRole="alert">{message}</Text>
      <TouchableOpacity style={styles.textBtn} onPress={onRetry} accessibilityRole="button" accessibilityLabel="Thử tải lại danh sách">
        <Text style={styles.textBtnLabel}>Thử lại</Text>
      </TouchableOpacity>
    </View>
  );
}

/** What the customer paid and what FixHome deducted to reach the amount credited (lines from earningBreakdownLines). */

function EarningBreakdown({ styles, tx, invoice, error, onClose }: { styles: WalletStyles; tx: WalletTransaction; invoice: Record<string, number> | null; error: string | null; onClose: () => void }) {
  if (!invoice) return (
    <>
      {error ? <Text style={styles.bodySmall}>{error}</Text> : <ActivityIndicator />}
      <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 12 }]} onPress={onClose} accessibilityRole="button"><Text style={styles.secondaryBtnText}>Đóng</Text></TouchableOpacity>
    </>
  );
  const line = ({ key, label, value, minus, bold }: EarningBreakdownLine) => (
    <View key={key} testID={`earning-line-${key}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 6 }}>
      <Text style={[bold ? styles.rowTitle : styles.bodySmall, styles.flex1]}>{label}</Text>
      <Text style={styles.rowTitle}>{minus ? '-' : ''}{formatVnd(value)}</Text>
    </View>
  );
  return (
    <>
      {!!tx.description && <Text style={[styles.bodySmall, { marginBottom: 8 }]}>{tx.description}</Text>}
      {earningBreakdownLines(invoice, tx.amount).map(line)}
      <TouchableOpacity style={[styles.secondaryBtn, { marginTop: 12 }]} onPress={onClose} accessibilityRole="button"><Text style={styles.secondaryBtnText}>Đóng</Text></TouchableOpacity>
    </>
  );
}

/** Centered dialog that keeps its fields above the keyboard and scrolls when content is tall. */
function FormModal({ styles, visible, title, reduceMotion, onClose, children }: {
  styles: WalletStyles;
  visible: boolean;
  title: string;
  reduceMotion?: boolean;
  onClose: () => void;
  children: React.ReactNode;
}) {
  return (
    <Modal visible={visible} transparent animationType={reduceMotion ? 'none' : 'fade'} onRequestClose={onClose}>
      <KeyboardAvoidingView style={styles.modalOverlay} behavior={KEYBOARD_AVOIDING_BEHAVIOR}>
        <View style={styles.modalCard}>
          <ScrollView keyboardShouldPersistTaps="handled" showsVerticalScrollIndicator={false}>
            <Text style={styles.modalTitle} accessibilityRole="header">{title}</Text>
            {children}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const getStyles = (colors: ReturnType<typeof useAppTheme>['colors']) => StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background },
  flex1: { flex: 1, minWidth: 0 },
  pad12: { padding: 12 },
  disabled: { opacity: 0.5 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 8, paddingVertical: 4 },
  backBtn: { width: 44, height: 44, justifyContent: 'center', alignItems: 'center' },
  headerTitleGroup: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 1 },
  headerEyebrow: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, fontWeight: '600' },
  headerTitle: { fontSize: 18, lineHeight: 24, fontWeight: '700', color: colors.text },
  scrollContent: { paddingHorizontal: 16, paddingTop: 8, paddingBottom: 40, gap: 12 },
  centerBlock: { alignItems: 'center', gap: 12, marginTop: 40 },
  mutedText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  errorText: { fontSize: 14, lineHeight: 20, color: colors.error, textAlign: 'center' },

  caption: { fontSize: 12, lineHeight: 16, fontWeight: '500', color: colors.textSecondary },
  bodySmall: { fontSize: 14, lineHeight: 20, color: colors.textSecondary },
  rowTitle: { fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  hintText: { fontSize: 12, lineHeight: 16, color: colors.textSecondary, marginBottom: 12 },

  heroCard: { backgroundColor: '#193E70', borderRadius: 20, borderWidth: 1, borderColor: '#193E70', padding: 16, gap: 8 },
  heroCaptionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  heroCaption: { fontSize: 12, lineHeight: 18, fontWeight: '600', color: '#FFFFFF' },
  heroMinBalance: { fontSize: 12, lineHeight: 18, color: '#EAF2FF' },
  heroBalance: { fontSize: 32, lineHeight: 40, fontWeight: '700', color: '#FFFFFF' },
  heroActions: { flexDirection: 'row', gap: 12, marginTop: 8 },
  primaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderRadius: 14, backgroundColor: colors.primaryStrong, paddingHorizontal: 16 },
  primaryBtnText: { color: colors.surface, fontSize: 16, lineHeight: 24, fontWeight: '600' },
  secondaryBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, minHeight: 48, borderRadius: 14, borderWidth: 1.5, borderColor: colors.primaryStrong, backgroundColor: colors.surface, paddingHorizontal: 16 },
  secondaryBtnText: { color: colors.primaryStrong, fontSize: 16, lineHeight: 24, fontWeight: '600' },
  textBtn: { minHeight: 44, minWidth: 44, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 8 },
  textBtnLabel: { color: colors.primaryStrong, fontSize: 14, lineHeight: 20, fontWeight: '700' },

  banner: { flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 14, padding: 12 },
  bannerText: { flex: 1, fontSize: 14, lineHeight: 20, fontWeight: '500' },

  statGrid: { gap: 8 },
  statRow: { flexDirection: 'row', gap: 8 },
  statCard: { flex: 1, backgroundColor: colors.surface, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: colors.border, gap: 4 },
  statValue: { fontSize: 14, lineHeight: 20, fontWeight: '700', color: colors.text },

  bankCard: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.surface, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: colors.border },
  iconTile: { width: 40, height: 40, borderRadius: 8, backgroundColor: colors.primarySoft, alignItems: 'center', justifyContent: 'center' },
  bankList: { maxHeight: 200, borderWidth: 1, borderColor: colors.border, borderRadius: 14, marginBottom: 12 },
  selectedBank: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56, borderWidth: 1, borderColor: colors.primaryStrong, backgroundColor: colors.primarySoft, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 8, marginBottom: 12 },
  bankOption: { minHeight: 56, justifyContent: 'center', paddingHorizontal: 12, paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.divider },
  bankOptionActive: { backgroundColor: colors.primarySoft },
  destinationBox: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: 1, borderColor: colors.border, borderRadius: 14, padding: 12, marginBottom: 12 },

  segment: { flexDirection: 'row', backgroundColor: colors.surface, borderRadius: 14, padding: 4, borderWidth: 1, borderColor: colors.border },
  segmentBtn: { flex: 1, minHeight: 44, justifyContent: 'center', alignItems: 'center', borderRadius: 10 },
  segmentBtnActive: { backgroundColor: colors.primarySoft },
  segmentText: { fontSize: 14, lineHeight: 20, fontWeight: '500', color: colors.textSecondary },
  segmentTextActive: { color: colors.primaryStrong, fontWeight: '700' },

  filterScroll: { flexGrow: 0 },
  filterRow: { gap: 8 },
  filterChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  filterChipActive: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  filterChipText: { fontSize: 14, lineHeight: 20, color: colors.textSecondary, fontWeight: '500' },
  filterChipTextActive: { color: colors.surface, fontWeight: '700' },

  listSpinner: { marginVertical: 16 },
  emptyText: { textAlign: 'center', fontSize: 14, lineHeight: 20, color: colors.textSecondary, marginTop: 16 },
  txRow: { flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', backgroundColor: colors.surface, borderRadius: 14, padding: 12, borderWidth: 1, borderColor: colors.border, gap: 12 },
  txAmount: { fontSize: 16, lineHeight: 24, fontWeight: '700', color: colors.text },
  amountCol: { alignItems: 'flex-end', gap: 6 },
  reasonText: { fontSize: 12, lineHeight: 16, color: colors.error, marginTop: 4 },

  pagerRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 16 },
  pagerTextDisabled: { color: colors.muted },

  modalOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', padding: 16 },
  modalCard: { backgroundColor: colors.surface, borderRadius: 20, padding: 16, maxHeight: '90%' },
  modalTitle: { fontSize: 20, lineHeight: 28, fontWeight: '600', color: colors.text, marginBottom: 16 },
  fieldLabel: { fontSize: 14, lineHeight: 20, color: colors.text, marginBottom: 8, fontWeight: '500' },
  presetRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 16 },
  presetChip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 10, borderWidth: 1, borderColor: colors.border },
  presetChipActive: { backgroundColor: colors.primaryStrong, borderColor: colors.primaryStrong },
  presetChipText: { fontSize: 14, lineHeight: 20, color: colors.text, fontWeight: '600' },
  presetChipTextActive: { color: colors.surface },
  input: { width: '100%', minHeight: 48, backgroundColor: colors.background, borderWidth: 1, borderColor: colors.textSecondary, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 12, fontSize: 16, color: colors.text, marginBottom: 12 },
  modalError: { color: colors.error, fontSize: 14, lineHeight: 20, marginBottom: 8 },
  modalActions: { flexDirection: 'row', gap: 12, marginTop: 4 },
});
