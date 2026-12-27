import { formatVnd } from '../../utils/format';
import type { PaginationMeta } from '../../types';
import type {
  BankAccount,
  BankOption,
  TopUpResult,
  WalletSummary,
  WalletTransaction,
  WalletTxType,
  WithdrawalDecision,
  WithdrawalRequest,
} from '../../types/wallet.types';
import { extractApiErrorMessage, isPersonName } from '../../utils/input-validation';
import { parseWholeVndInput } from '../../features/order-flow/shared/m6-amount-input';

export const MIN_TOP_UP = 10_000;
export const MAX_TOP_UP = 50_000_000;
/**
 * PO decision (29/09/2026). The backend sends its own figure as
 * minimumWithdrawal; this is only the fallback for an older backend.
 */
export const MIN_WITHDRAWAL = 10_000;
/** #417: the server's cap (a guard against a typo of extra zeros). */
export const MAX_WITHDRAWAL = 500_000_000;
/** #397: "500.000.000" is 11 characters; a couple more leave room for a trailing "đ", nothing for a pasted essay. */
export const MONEY_INPUT_MAX_LENGTH = 13;
/** #397: shown when the text is not a whole amount (decimals, a sign, letters, wrong grouping). */
export const MONEY_FORMAT_MESSAGE = 'Nhập số tiền bằng chữ số, ví dụ 150.000';

/**
 * #397: strict reading of an amount typed by the technician. Digits with optional thousand dots only: "150000.5", "100.000,50"
 * and "-50000" are refused (NaN) instead of being reshaped into another amount by stripping every non-digit.
 */
export function parseMoneyText(text: string): number {
  return parseWholeVndInput(text, { min: 0, max: Number.MAX_SAFE_INTEGER }) ?? Number.NaN;
}

export interface WalletUiState {
  loading: boolean;
  refreshing: boolean;
  summary: WalletSummary | null;
  error: string | null;

  txFilter: WalletTxType | 'ALL';
  transactions: WalletTransaction[];
  transactionsTotal: number;
  transactionsPage: number;
  transactionsLoading: boolean;
  /** The list could not be read: shown with "Thử lại", never as an empty history. */
  transactionsError: string | null;

  withdrawals: WithdrawalRequest[];
  withdrawalsTotal: number;
  withdrawalsPage: number;
  withdrawalsLoading: boolean;
  withdrawalsError: string | null;

  topUpBusy: boolean;
  topUpPending: boolean;
  topUpError: string | null;

  withdrawBusy: boolean;
  withdrawError: string | null;

  /** The one account withdrawals are paid to; null until saved. */
  bankAccount: BankAccount | null;
  banks: BankOption[];
  /** The bank list could not be read: the form shows "Thử lại" instead of a spinner that never ends. */
  banksError: string | null;
  bankBusy: boolean;
  bankError: string | null;
}

export const initialWalletState: WalletUiState = {
  loading: true,
  refreshing: false,
  summary: null,
  error: null,
  txFilter: 'ALL',
  transactions: [],
  transactionsTotal: 0,
  transactionsPage: 0,
  transactionsLoading: false,
  transactionsError: null,
  withdrawals: [],
  withdrawalsTotal: 0,
  withdrawalsPage: 0,
  withdrawalsLoading: false,
  withdrawalsError: null,
  topUpBusy: false,
  topUpPending: false,
  topUpError: null,
  withdrawBusy: false,
  withdrawError: null,
  bankAccount: null,
  banks: [],
  banksError: null,
  bankBusy: false,
  bankError: null,
};

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export interface BankAccountInput {
  bankBin: string;
  accountNumber: string;
  accountName: string;
}

export interface WalletDeps {
  getTechnicianId: () => string | null;
  isFocused: () => boolean;
  getWallet: () => Promise<WalletSummary>;
  getTransactions: (
    page: number,
    type?: WalletTxType,
  ) => Promise<{ data: WalletTransaction[]; meta: PaginationMeta }>;
  getWithdrawals: (
    page: number,
  ) => Promise<{ data: WithdrawalRequest[]; meta: PaginationMeta }>;
  topUp: (amount: number) => Promise<TopUpResult>;
  getBankAccount: () => Promise<BankAccount | null>;
  listBanks: () => Promise<BankOption[]>;
  saveBankAccount: (dto: BankAccountInput) => Promise<BankAccount>;
  /**
   * Only the amount: where the money goes is the saved, KYC-checked account.
   * Answers with the payout result — there is no approval step.
   */
  requestWithdrawal: (amount: number) => Promise<WithdrawalDecision>;
  openExternalUrl: (url: string) => Promise<void>;
  onAccessDenied: () => void;
}

export function validateTopUp(amount: number): string | null {
  if (!Number.isSafeInteger(amount)) return MONEY_FORMAT_MESSAGE;
  if (amount < MIN_TOP_UP || amount > MAX_TOP_UP) {
    return `Số tiền nạp từ ${formatVnd(MIN_TOP_UP)} đến ${formatVnd(MAX_TOP_UP)}`;
  }
  return null;
}

export function minimumWithdrawalOf(summary: WalletSummary | null): number {
  return summary?.minimumWithdrawal ?? MIN_WITHDRAWAL;
}

export function validateWithdrawal(
  amount: number,
  withdrawableBalance: number,
  minimum: number = MIN_WITHDRAWAL,
): string | null {
  if (!Number.isSafeInteger(amount)) return MONEY_FORMAT_MESSAGE;
  // #417: a very long number is too much, not too little.
  if (amount > MAX_WITHDRAWAL) {
    return `Số tiền rút tối đa ${formatVnd(MAX_WITHDRAWAL)} mỗi lần`;
  }
  if (amount < minimum) {
    return `Số tiền rút tối thiểu ${formatVnd(minimum)}`;
  }
  if (amount > withdrawableBalance) {
    return 'Số tiền vượt quá số dư có thể rút';
  }
  return null;
}

/**
 * The same shape the server enforces, checked first so a typo never costs a
 * round trip. Whether the name matches KYC only the server can say.
 */
export function validateBankAccount(dto: BankAccountInput): string | null {
  if (!dto.bankBin) return 'Vui lòng chọn ngân hàng';
  if (!/^\d{6,19}$/.test(dto.accountNumber.trim())) {
    return 'Số tài khoản chỉ gồm chữ số, từ 6 đến 19 số';
  }
  const name = dto.accountName.trim();
  if (!name) return 'Vui lòng nhập tên chủ tài khoản';
  if (name.length > 128) return 'Tên chủ tài khoản tối đa 128 ký tự';
  if (!isPersonName(name)) return 'Tên chủ tài khoản chỉ gồm chữ cái, khoảng trắng, dấu chấm, nháy đơn hoặc gạch nối';
  return null;
}

/** One withdrawal at a time: waiting for approval, or still moving to the bank. */
export function openWithdrawalOf(
  state: Pick<WalletUiState, 'summary' | 'withdrawals'>,
): 'PENDING' | 'PROCESSING' | null {
  if (
    (state.summary?.processingWithdrawal ?? 0) > 0 ||
    state.withdrawals.some((w) => w.status === 'PROCESSING')
  ) {
    return 'PROCESSING';
  }
  if (
    (state.summary?.pendingWithdrawal ?? 0) > 0 ||
    state.withdrawals.some((w) => w.status === 'PENDING')
  ) {
    return 'PENDING';
  }
  return null;
}

const TOP_UP_NO_LINK_MESSAGE = 'Chưa tạo được giao dịch nạp tiền. Vui lòng thử lại sau.';

function errorCodeOf(error: unknown): string | undefined {
  return (error as { response?: { data?: { error?: { code?: string } } } } | null)?.response
    ?.data?.error?.code;
}

/**
 * A definite "no" from the server: the payment gateway is off
 * (PAYMENT_PROVIDER_UNAVAILABLE, sent as 503) or the request itself was
 * rejected (4xx). Only a lost answer leaves the result unknown.
 */
function isTopUpRefused(error: unknown): boolean {
  if (errorCodeOf(error) === 'PAYMENT_PROVIDER_UNAVAILABLE') return true;
  const status = statusOf(error);
  return status !== undefined && status >= 400 && status < 500;
}

/**
 * Night 27/12: the server rewrites every 5xx code to a generic one (INTERNAL_SERVER_ERROR, SERVICE_UNAVAILABLE), so
 * "5xx without a code" never happened and a 500 after the payout started read as a plain failure inviting a blind
 * retry. No answer, a timeout, 408, 429 or any 5xx is unclear; only a named refusal (payout gateway off) is a "no".
 */
function isWithdrawalUnclear(error: unknown): boolean {
  const status = statusOf(error);
  if (status === undefined || status === 408 || status === 429) return true;
  return status >= 500 && errorCodeOf(error) !== 'PAYMENT_PROVIDER_UNAVAILABLE';
}

const LIST_LOAD_ERROR = 'Chưa tải được danh sách. Vui lòng thử lại.';

const OPEN_WITHDRAWAL_MESSAGE = {
  PENDING: 'Bạn đang có một yêu cầu rút tiền chờ xử lý.',
  PROCESSING: 'Bạn đang có một lệnh rút đang được chuyển về ngân hàng.',
} as const;

/** #407: the answer never came; the balance and withdrawals were read again. */
export const WITHDRAW_UNCLEAR_MESSAGE =
  'Chưa rõ kết quả rút tiền. Số dư và lịch sử rút tiền đã được tải lại, hãy kiểm tra trước khi rút lại để tránh rút hai lần.';

export function createWalletController(
  deps: WalletDeps,
  write: (state: WalletUiState) => void,
) {
  let state = { ...initialWalletState };
  let topUpSubmitting = false;
  let withdrawSubmitting = false;
  let bankSubmitting = false;
  let banksLoading = false;

  const publish = (patch: Partial<WalletUiState>) => {
    state = { ...state, ...patch };
    write(state);
  };

  const same = (technicianId: string) =>
    deps.isFocused() && deps.getTechnicianId() === technicianId;

  function denyAccess() {
    state = { ...initialWalletState, loading: false };
    write(state);
    deps.onAccessDenied();
  }

  async function loadSummary(refresh = false): Promise<void> {
    const technicianId = deps.getTechnicianId();
    if (!technicianId || !deps.isFocused()) return;
    publish({ loading: !refresh, refreshing: refresh, error: null });
    try {
      const summary = await deps.getWallet();
      if (!same(technicianId)) return;
      publish({ loading: false, refreshing: false, summary, error: null });
    } catch (error) {
      if (!same(technicianId)) return;
      if (statusOf(error) === 401 || statusOf(error) === 403) return denyAccess();
      publish({
        loading: false,
        refreshing: false,
        error: 'Không thể tải thông tin ví. Vui lòng thử lại.',
      });
    }
  }

  async function loadTransactions(page = 1): Promise<void> {
    const technicianId = deps.getTechnicianId();
    if (!technicianId || !deps.isFocused()) return;
    publish({ transactionsLoading: true, transactionsError: null });
    try {
      const type = state.txFilter === 'ALL' ? undefined : state.txFilter;
      const res = await deps.getTransactions(page, type);
      if (!same(technicianId)) return;
      publish({
        transactions: res.data,
        transactionsTotal: res.meta.total,
        transactionsPage: page,
        transactionsLoading: false,
      });
    } catch {
      if (!same(technicianId)) return;
      publish({ transactionsLoading: false, transactionsError: LIST_LOAD_ERROR });
    }
  }

  async function loadWithdrawals(page = 1): Promise<void> {
    const technicianId = deps.getTechnicianId();
    if (!technicianId || !deps.isFocused()) return;
    publish({ withdrawalsLoading: true, withdrawalsError: null });
    try {
      const res = await deps.getWithdrawals(page);
      if (!same(technicianId)) return;
      publish({
        withdrawals: res.data,
        withdrawalsTotal: res.meta.total,
        withdrawalsPage: page,
        withdrawalsLoading: false,
      });
    } catch {
      if (!same(technicianId)) return;
      publish({ withdrawalsLoading: false, withdrawalsError: LIST_LOAD_ERROR });
    }
  }

  async function loadBankAccount(): Promise<void> {
    const technicianId = deps.getTechnicianId();
    if (!technicianId || !deps.isFocused()) return;
    try {
      const bankAccount = await deps.getBankAccount();
      if (!same(technicianId)) return;
      publish({ bankAccount });
    } catch {
      // Not fatal: the withdraw flow asks for an account again if it is missing.
    }
  }

  /** The bank list only matters once the form opens, so it loads lazily. */
  async function loadBanks(): Promise<void> {
    if (state.banks.length > 0 || banksLoading) return;
    banksLoading = true;
    if (state.banksError) publish({ banksError: null });
    try {
      publish({ banks: await deps.listBanks(), banksError: null });
    } catch {
      publish({ banksError: 'Không tải được danh sách ngân hàng. Vui lòng thử lại.' });
    } finally {
      banksLoading = false;
    }
  }

  function setTxFilter(filter: WalletTxType | 'ALL'): void {
    publish({ txFilter: filter });
    void loadTransactions(1);
  }

  async function refreshAll(): Promise<void> {
    await Promise.all([
      loadSummary(true),
      loadTransactions(state.transactionsPage || 1),
      loadWithdrawals(state.withdrawalsPage || 1),
      loadBankAccount(),
    ]);
  }

  async function startTopUp(amount: number): Promise<boolean> {
    if (topUpSubmitting || state.topUpBusy) return false;
    const technicianId = deps.getTechnicianId();
    if (!technicianId) return false;
    const validationError = validateTopUp(amount);
    if (validationError) {
      publish({ topUpError: validationError });
      return false;
    }
    topUpSubmitting = true;
    publish({ topUpBusy: true, topUpError: null });
    try {
      const result = await deps.topUp(amount);
      if (!same(technicianId)) return false;
      if (result.paymentUrl) {
        publish({ topUpBusy: false, topUpPending: true });
        try {
          await deps.openExternalUrl(result.paymentUrl);
        } catch {
          if (!same(technicianId)) return true;
          publish({
            topUpError: 'Không mở được VNPay. Vui lòng kiểm tra số dư trước khi thử lại.',
          });
        }
        return true;
      }
      // PO 07/10/2026: there is no simulated top-up. Money only moves through
      // VNPay, so an answer without a payment link credited nothing.
      publish({ topUpBusy: false, topUpPending: false, topUpError: TOP_UP_NO_LINK_MESSAGE });
      return false;
    } catch (error) {
      if (!same(technicianId)) return false;
      if (statusOf(error) === 401 || statusOf(error) === 403) {
        denyAccess();
        return false;
      }
      if (isTopUpRefused(error)) {
        // The server said no before creating a payment: nothing to reconcile.
        publish({
          topUpBusy: false,
          topUpPending: false,
          topUpError: extractApiErrorMessage(error, TOP_UP_NO_LINK_MESSAGE),
        });
        return false;
      }
      publish({
        topUpBusy: false,
        topUpPending: true,
        topUpError: 'Kết quả nạp tiền chưa xác định. Vui lòng kiểm tra số dư trước khi nạp lại.',
      });
      return false;
    } finally {
      topUpSubmitting = false;
      // Left the screen while waiting: the answer is dropped, but the button must not stay locked for the next visit.
      if (state.topUpBusy) publish({ topUpBusy: false });
    }
  }

  async function reconcileTopUp(): Promise<void> {
    if (!state.topUpPending) return;
    await loadSummary(true);
    publish({ topUpPending: false });
  }

  async function submitBankAccount(dto: BankAccountInput): Promise<boolean> {
    if (bankSubmitting || state.bankBusy) return false;
    const technicianId = deps.getTechnicianId();
    if (!technicianId) return false;
    const validationError = validateBankAccount(dto);
    if (validationError) {
      publish({ bankError: validationError });
      return false;
    }
    bankSubmitting = true;
    publish({ bankBusy: true, bankError: null });
    try {
      const bankAccount = await deps.saveBankAccount({
        bankBin: dto.bankBin,
        accountNumber: dto.accountNumber.trim(),
        accountName: dto.accountName.trim(),
      });
      if (!same(technicianId)) return false;
      publish({ bankBusy: false, bankAccount });
      return true;
    } catch (error) {
      if (!same(technicianId)) return false;
      if (statusOf(error) === 401 || statusOf(error) === 403) {
        denyAccess();
        return false;
      }
      // The server's reason matters here: it names the KYC name to match.
      publish({
        bankBusy: false,
        bankError: extractApiErrorMessage(error, 'Không lưu được tài khoản ngân hàng'),
      });
      return false;
    } finally {
      bankSubmitting = false;
      if (state.bankBusy) publish({ bankBusy: false });
    }
  }

  /**
   * Withdraw and get the payout result back at once, or null when nothing was
   * sent (a validation error, or the server refused before moving money).
   */
  /**
   * #397: every check the app can make before money moves, so the screen asks for confirmation only for an amount that would be
   * sent. Publishes the reason and returns false when it would not.
   */
  function checkWithdrawal(amount: number): boolean {
    if (withdrawSubmitting || state.withdrawBusy) return false;
    if (!deps.getTechnicianId() || !state.summary) return false;
    if (!state.bankAccount) {
      publish({ withdrawError: 'Bạn cần khai báo tài khoản ngân hàng nhận tiền trước khi rút.' });
      return false;
    }
    const open = openWithdrawalOf(state);
    if (open) {
      publish({ withdrawError: OPEN_WITHDRAWAL_MESSAGE[open] });
      return false;
    }
    const validationError = validateWithdrawal(
      amount,
      state.summary.withdrawableBalance,
      minimumWithdrawalOf(state.summary),
    );
    if (validationError) {
      publish({ withdrawError: validationError });
      return false;
    }
    if (state.withdrawError) publish({ withdrawError: null });
    return true;
  }

  /** #397: same idea for a top-up before VNPay opens. */
  function checkTopUp(amount: number): boolean {
    const validationError = validateTopUp(amount);
    publish({ topUpError: validationError });
    return validationError === null;
  }

  async function submitWithdrawal(amount: number): Promise<WithdrawalDecision | null> {
    if (!checkWithdrawal(amount)) return null;
    const technicianId = deps.getTechnicianId();
    if (!technicianId) return null;
    withdrawSubmitting = true;
    publish({ withdrawBusy: true, withdrawError: null });
    try {
      const result = await deps.requestWithdrawal(amount);
      if (!same(technicianId)) return null;
      publish({ withdrawBusy: false });
      await refreshAll();
      return result;
    } catch (error) {
      if (!same(technicianId)) return null;
      if (statusOf(error) === 401 || statusOf(error) === 403) {
        denyAccess();
        return null;
      }
      const status = statusOf(error);
      // #407: no answer (timeout, network) or a server fault: the payout may have happened. The endpoint takes no idempotency
      // key, so never invite a blind retry: read the balance and the withdrawals again first (an open payout then blocks a
      // second one through openWithdrawalOf) and say what to check.
      if (isWithdrawalUnclear(error)) {
        publish({ withdrawBusy: false, withdrawError: WITHDRAW_UNCLEAR_MESSAGE });
        await refreshAll();
        return null;
      }
      const message = extractApiErrorMessage(
        error,
        status === 409
          ? OPEN_WITHDRAWAL_MESSAGE.PENDING
          : 'Rút tiền không thành công. Vui lòng thử lại.',
      );
      publish({ withdrawBusy: false, withdrawError: message });
      return null;
    } finally {
      withdrawSubmitting = false;
      if (state.withdrawBusy) publish({ withdrawBusy: false });
    }
  }

  function focus(): Promise<void> {
    // Coming back to the tab keeps the wallet on screen and reads it again quietly; only the first visit shows the loader.
    const shown = state.summary !== null && !state.error;
    if (!shown) { state = { ...initialWalletState }; write(state); }
    return Promise.all([
      loadSummary(shown),
      loadTransactions(1),
      loadWithdrawals(1),
      loadBankAccount(),
    ]).then(() => undefined);
  }

  /** A new withdrawal form starts clean: an old "chưa rõ" or refusal belongs to the attempt it was about. */
  function clearWithdrawError(): void {
    if (state.withdrawError) publish({ withdrawError: null });
  }

  return {
    focus,
    clearWithdrawError,
    refreshAll,
    loadTransactions,
    loadWithdrawals,
    loadBanks,
    setTxFilter,
    startTopUp,
    reconcileTopUp,
    submitBankAccount,
    submitWithdrawal,
    checkWithdrawal,
    checkTopUp,
  };

}
