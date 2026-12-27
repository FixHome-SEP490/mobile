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

type JobWallet = Pick<WalletSummary, 'eligibleForJobs' | 'minimumBalance' | 'availableBalance' | 'withdrawableBalance' | 'cooperationState' | 'minimumReleased'>;

/** The job minimum was given back. An older server does not say so; then a fully withdrawable, not eligible wallet is one. */
export function minimumReleasedOf(wallet: JobWallet): boolean {
  if (wallet.minimumReleased !== undefined) return wallet.minimumReleased;
  return wallet.minimumBalance > 0 && wallet.availableBalance > 0 && !wallet.eligibleForJobs
    && wallet.withdrawableBalance >= wallet.availableBalance;
}

/** SM-07: cooperation comes first, the job minimum second. A technician who stopped is never "below the minimum". */
export function walletJobState(wallet: JobWallet): 'exited' | 'eligible' | 'below' {
  if (wallet.cooperationState === 'EXITED' || (!wallet.cooperationState && minimumReleasedOf(wallet))) return 'exited';
  return wallet.eligibleForJobs ? 'eligible' : 'below';
}

/** What is kept back out of the available balance; never negative. */
export function walletRetained(wallet: Pick<WalletSummary, 'availableBalance' | 'withdrawableBalance' | 'retainedBalance'>): number {
  const value = wallet.retainedBalance ?? wallet.availableBalance - wallet.withdrawableBalance;
  return Number.isFinite(value) && wallet.availableBalance > 0 ? Math.max(value, 0) : 0;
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

export type EarningBreakdownLine = { key: string; label: string; value: number; minus?: boolean; bold?: boolean };

const pctText = (v: number) => String(v).replace('.', ',');
const pctOf = (rate: number) => Math.round(rate * 1000) / 10;

/**
 * Lines of one order's wallet credit, from the invoice snapshot (bug 429, PO 26/12/2026): the service fee
 * with its rate on labour, and the parts fee with its rate on parts, apart. The parts fee is the server's
 * `partsWarrantyOpsFee`; only an invoice that does not carry it falls back to the remainder.
 */
export function earningBreakdownLines(invoice: Record<string, unknown>, credited: number): EarningBreakdownLine[] {
  const n = (key: string) => (Number.isFinite(Number(invoice[key])) ? Number(invoice[key]) : 0);
  const has = (key: string) => invoice[key] != null && invoice[key] !== '' && Number.isFinite(Number(invoice[key]));
  const labor = n('laborTotal'), parts = n('partsTotal'), grand = n('grandTotal');
  const serviceFee = n('commissionAmount'), fixHome = n('fixHomePartsTotal'), shipping = n('shippingFee');
  const partsFee = has('partsWarrantyOpsFee')
    ? n('partsWarrantyOpsFee')
    : Math.max(0, grand - serviceFee - fixHome - shipping - credited);
  const servicePct = pctOf(n('commissionRateSnapshot'));
  const partsPct = has('partsWarrantyOpsRateSnapshot')
    ? pctOf(n('partsWarrantyOpsRateSnapshot'))
    : parts > 0 ? Math.round(partsFee / parts * 1000) / 10 : 0;
  const lines: EarningBreakdownLine[] = [{ key: 'labor', label: 'Tiền công', value: labor }];
  if (parts > 0) lines.push({ key: 'parts', label: 'Linh kiện', value: parts });
  lines.push({ key: 'grand', label: 'Khách thanh toán', value: grand, bold: true });
  if (serviceFee > 0) lines.push({ key: 'serviceFee', label: `Phí dịch vụ${servicePct > 0 ? ` (${pctText(servicePct)}% tiền công)` : ''}`, value: serviceFee, minus: true });
  if (partsFee > 0) lines.push({ key: 'partsFee', label: `Phí linh kiện${partsPct > 0 ? ` (${pctText(partsPct)}% tiền linh kiện)` : ''}`, value: partsFee, minus: true });
  // #417: the warehouse flow is gone; an older order that still carries this amount shows it under the generic label.
  if (fixHome > 0) lines.push({ key: 'fixHome', label: FIXHOME_PARTS_LABEL, value: fixHome, minus: true });
  if (shipping > 0) lines.push({ key: 'shipping', label: 'Phí vận chuyển', value: shipping, minus: true });
  lines.push({ key: 'credited', label: 'Thực nhận vào ví', value: credited, bold: true });
  return lines;
}

export function maskAccountNumber(
accountNumber: string | null | undefined): string {
  const value = accountNumber?.trim() ?? '';
  if (!value) return '—';
  return value.length > 4 ? `•••• ${value.slice(-4)}` : value;
}
