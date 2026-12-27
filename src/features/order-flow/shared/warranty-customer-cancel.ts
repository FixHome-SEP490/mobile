/**
 * Night 27/12: a claim the customer cancelled is stored as rejected, told apart only by this note from the server
 * (warranty-claims.service). Both apps read it as "Không được bảo hành", as if a conclusion had been made.
 */
export const CUSTOMER_CANCELLED_NOTE = 'Khách hàng đã hủy yêu cầu.';

export const isCustomerCancelledClaim = (claim: { status: string; resolutionNotes?: string | null }) =>
  claim.status === 'rejected' && claim.resolutionNotes?.trim() === CUSTOMER_CANCELLED_NOTE;
