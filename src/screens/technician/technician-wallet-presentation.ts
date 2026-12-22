import type { WalletSummary } from '../../types/wallet.types';

export type WalletSummaryDisplayRow = {
  key: 'availableBalance' | 'securityReserveHeld' | 'withdrawableBalance' | 'pendingWithdrawal' | 'processingWithdrawal';
  label: string;
  value: number | undefined;
};

export function getWalletSummaryDisplayRows(
  summary: Pick<
    WalletSummary,
    'availableBalance' | 'withdrawableBalance' | 'pendingWithdrawal' | 'processingWithdrawal'
  > & Partial<Pick<WalletSummary, 'securityReserveHeld'>>,
): WalletSummaryDisplayRow[] {
  // V3 C03: a held security reserve is its own line, only when there is one; it is never folded into the job minimum.
  const reserve = typeof summary.securityReserveHeld === 'number' && summary.securityReserveHeld > 0
    ? [{ key: 'securityReserveHeld' as const, label: 'Khoản bảo đảm đang giữ', value: summary.securityReserveHeld }] : [];
  return [
    { key: 'availableBalance', label: 'Số dư khả dụng', value: summary.availableBalance },
    ...reserve,
    { key: 'withdrawableBalance', label: 'Có thể rút', value: summary.withdrawableBalance },
    { key: 'pendingWithdrawal', label: 'Chờ rút', value: summary.pendingWithdrawal },
    { key: 'processingWithdrawal', label: 'Đang chuyển', value: summary.processingWithdrawal },
  ];
}

export function maskAccountNumber(accountNumber: string | null | undefined): string {
  const value = accountNumber?.trim() ?? '';
  if (!value) return '—';
  return value.length > 4 ? `•••• ${value.slice(-4)}` : value;
}
