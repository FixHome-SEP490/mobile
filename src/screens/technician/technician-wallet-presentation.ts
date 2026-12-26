import type { WalletSummary } from '../../types/wallet.types';

export type WalletSummaryDisplayRow = {
  key: 'availableBalance' | 'securityReserveHeld' | 'withdrawableBalance' | 'pendingWithdrawal' | 'processingWithdrawal';
  label: string;
  value: number | undefined;
};

/** Real money held after the technician stopped cooperating (never the test ledger); 0 when none or unknown. */
export function heldReserveOf(summary: Partial<Pick<WalletSummary, 'securityReserveHeld' | 'securityHold'>> | null | undefined): number {
  const held = Number(summary?.securityHold?.heldVnd ?? summary?.securityReserveHeld);
  return Number.isSafeInteger(held) && held > 0 ? held : 0;
}

export function getWalletSummaryDisplayRows(
  summary: Pick<
    WalletSummary,
    'availableBalance' | 'withdrawableBalance' | 'pendingWithdrawal' | 'processingWithdrawal'
  > & Partial<Pick<WalletSummary, 'securityReserveHeld' | 'securityHold'>>,
): WalletSummaryDisplayRow[] {
  // V3 C03: a held security reserve is its own line, only when there is one; it is never folded into the job minimum.
  const held = heldReserveOf(summary);
  const reserve = held > 0 ? [{ key: 'securityReserveHeld' as const, label: 'Khoản bảo đảm đang giữ', value: held }] : [];
  return [
    { key: 'availableBalance', label: 'Số dư khả dụng', value: summary.availableBalance },
    ...reserve,
    { key: 'withdrawableBalance', label: 'Có thể rút', value: summary.withdrawableBalance },
    { key: 'pendingWithdrawal', label: 'Chờ rút', value: summary.pendingWithdrawal },
    { key: 'processingWithdrawal', label: 'Đang chuyển', value: summary.processingWithdrawal },
  ];
}

/** #417: the generic label for parts money deducted on an older order (no "FixHome cấp": the warehouse flow was removed). */
export const FIXHOME_PARTS_LABEL = 'Phí linh kiện';

export function maskAccountNumber(
accountNumber: string | null | undefined): string {
  const value = accountNumber?.trim() ?? '';
  if (!value) return '—';
  return value.length > 4 ? `•••• ${value.slice(-4)}` : value;
}
