// src/types/wallet.types.ts
export interface WalletSummary {
  id: string;
  technicianId: string;
  balance: number;
  pendingWithdrawal: number;
  /** Approved and already debited, on its way to the bank. */
  processingWithdrawal?: number;
  minimumBalance: number;
  /** Smallest amount one withdrawal may be, set by the backend. */
  minimumWithdrawal?: number;
  availableBalance: number;
  /** V3 C03: security reserve held after the technician stopped cooperating; lowers withdrawable only. Absent on older servers. */
  securityReserveHeld?: number;
  /** The live hold and what is left to withdraw; null or absent when nothing is held. */
  securityHold?: { heldVnd: number; withdrawableVnd: number } | null;
  withdrawableBalance: number;
  eligibleForJobs: boolean;
  /** SM-07: cooperation is separate from the job minimum. These four are absent on older servers. */
  cooperationState?: 'ACTIVE' | 'EXITED';
  /** The server confirmed every old job is over: the job minimum no longer stays behind. */
  minimumReleased?: boolean;
  /** What stays in the wallet out of the available balance. */
  retainedBalance?: number;
  obligationsClearedAt?: string | null;
}

export type WalletTxType =
  | 'TOP_UP'
  | 'WITHDRAW'
  | 'WITHDRAW_REFUND'
  | 'ONLINE_EARNING'
  | 'PLATFORM_FEE'
  | 'ADJUSTMENT'
  | 'GUARANTEE_COMPENSATION';

export interface WalletTransaction {
  id: string;
  walletId: string;
  type: WalletTxType;
  amount: number;
  balanceBefore: number;
  balanceAfter: number;
  referenceType?: string | null;
  referenceId?: string | null;
  description?: string | null;
  createdAt: string;
  /** What the line belongs to, resolved by the server; absent on older servers. */
  link?: { serviceOrderId?: string | null; serviceOrderCode?: string | null; guaranteeReason?: string | null } | null;
}

export type WithdrawalReqStatus =
  | 'PENDING'
  | 'PROCESSING'
  | 'SUCCESS'
  | 'REJECTED'
  | 'FAILED';

export interface WithdrawalRequest {
  id: string;
  walletId: string;
  technicianId: string;
  amount: number;
  bankBin?: string | null;
  bankName: string | null;
  bankAccountNumber: string | null;
  bankAccountName: string | null;
  status: WithdrawalReqStatus;
  requestedAt: string;
  processedAt?: string | null;
  rejectReason?: string | null;
  /** Reference the bank printed on the transfer: proof the money moved. */
  payoutBankReference?: string | null;
  failureReason?: string | null;
}

/**
 * What withdrawing answers with. There is no approval step, so this is the
 * payout itself: SUCCESS, PROCESSING (bank still working) or FAILED (money
 * back in the wallet), plus a sentence to show the technician.
 */
export type WithdrawalDecision = WithdrawalRequest & { message: string };

/** A bank that can receive payouts, keyed by the BIN payOS routes on. */
export interface BankOption {
  bin: string;
  code: string;
  shortName: string;
  name: string;
}

/** The one account a technician's withdrawals are paid to. */
export interface BankAccount {
  bankBin: string;
  bankCode: string;
  bankName: string;
  accountNumber: string;
  /** Upper case, no accents, exactly as the bank prints it. */
  accountName: string;
  updatedAt: string;
}

export interface TopUpResult {
  success: boolean;
  paymentId: string;
  balanceAfter: number | null;
  paymentUrl?: string | null;
  message: string;
}
