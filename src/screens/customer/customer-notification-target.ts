import type { CustomerNotificationItem } from '../../api/notifications.api';
import type { MySupportCase } from '../../api/support-cases.api';

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CustomerNotificationTarget =
  | { name: 'CustomerBookingDetail'; params: { bookingId: string; released?: true } }
  | { name: 'CustomerOrderDetail'; params: { serviceOrderId: string } | { serviceOrderId: string; screen: 'SupportCaseDetail'; params: { caseId: string } } }
  | { name: 'CustomerVisit'; params: { visitGroupId: string } }
  | { name: 'CustomerWarranties'; params: { orderId: string } }
  | { name: 'CustomerWarrantyClaimDetail'; params: { claimId: string } }
  | { name: 'ChatThread'; params: { conversationId: string; counterpartName: string } }
  | { name: 'SupportCaseStandalone'; params: { caseId: string } }
  | { name: 'CustomerKyc' }
  | { name: 'CustomerWallet' }
  | { name: 'CustomerWithdraw' };

export interface CustomerNotificationTargetDeps {
  getSupportCase: (id: string) => Promise<MySupportCase>;
}

function validId(value: unknown): string | null {
  return typeof value === 'string' && UUID.test(value.trim())
    ? value.trim()
    : null;
}

export async function resolveCustomerNotificationTarget(
  item: Pick<CustomerNotificationItem, 'referenceId' | 'referenceType'> & { type?: string },
  deps: CustomerNotificationTargetDeps,
): Promise<CustomerNotificationTarget | null> {
  const referenceId = validId(item.referenceId);
  if (!referenceId || typeof item.referenceType !== 'string') return null;

  const type = item.referenceType.trim().toUpperCase();

  // Night 27/12: these customer notices opened nothing. The id only names the record; the screen reads its own data.
  // An identity check that was refused opens the identity check screen.
  if (type === 'CUSTOMER_VERIFICATION') return { name: 'CustomerKyc' };
  // A balance changed by the support team opens the wallet and its history.
  if (type === 'CUSTOMER_WALLET_TRANSACTION') return { name: 'CustomerWallet' };
  // A withdrawal paid, refused or returned opens the withdrawal screen with its history.
  if (type === 'CUSTOMER_WITHDRAWAL') return { name: 'CustomerWithdraw' };

  if (type === 'BOOKING') {
    // The technician could not make it (BE 20/10/2026): the request page points to choosing another one.
    const released = item.type?.trim().toUpperCase() === 'TECHNICIAN_RELEASED';
    return {
      name: 'CustomerBookingDetail',
      params: released ? { bookingId: referenceId, released: true } : { bookingId: referenceId },
    };
  }

  // A missed call opens the chat it came from; the thread reads the other person's name itself.
  if (type === 'CONVERSATION') return { name: 'ChatThread', params: { conversationId: referenceId, counterpartName: '' } };

  // Multi-device visits, including VISIT_CASH_DECLARED, open the parent visit.
  if (type === 'VISIT_GROUP') return { name: 'CustomerVisit', params: { visitGroupId: referenceId } };

  // Warranty notices since 22/12/2026 point at the claim itself.
  if (type === 'WARRANTY_CLAIM') return { name: 'CustomerWarrantyClaimDetail', params: { claimId: referenceId } };

  // Older warranty notices (e.g. the technician finished, please confirm) open the warranty page of that order.
  if (type === 'SERVICE_ORDER' && item.type?.trim().toUpperCase().startsWith('WARRANTY_')) {
    return { name: 'CustomerWarranties', params: { orderId: referenceId } };
  }

  // A cash notice of a single order (CASH_INTENT_RECEIVED) carries the order id as a SOLO reference (FH-P07).
  if (type === 'SERVICE_ORDER' || type === 'SOLO') {
    return {
      name: 'CustomerOrderDetail',
      params: { serviceOrderId: referenceId },
    };
  }

  if (type !== 'SUPPORT_CASE') return null;

  // Case notices, chat messages included (SUPPORT_CHAT_MESSAGE), open that very case inside its order.
  const supportCase = await deps.getSupportCase(referenceId);
  // V4b M3: only the exact case asked for; an answer for another case never opens anything.
  if (validId(supportCase?.id) !== referenceId) return null;
  const serviceOrderId = validId(supportCase.serviceOrderId);
  if (serviceOrderId) {
    return {
      name: 'CustomerOrderDetail',
      params: { serviceOrderId, screen: 'SupportCaseDetail', params: { caseId: referenceId } },
    };
  }

  // A case without an order (a booking not yet turned into one) still opens that case, not the booking page (V3 S13).
  // N01: a general case has neither an order nor a booking and also opens by its id.
  if (supportCase.serviceOrderId == null && (validId(supportCase.bookingId) || supportCase.bookingId == null)) {
    return { name: 'SupportCaseStandalone', params: { caseId: referenceId } };
  }

  return null;
}
