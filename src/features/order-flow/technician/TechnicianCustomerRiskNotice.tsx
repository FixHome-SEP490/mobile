import React from 'react';
import { isHistoricalOrder } from '../../../api/orders.api';
import { readTechnicianGuarantee } from '../../../api/booking-guarantee.api';
import GuaranteeIndicator from '../../../components/technician/GuaranteeIndicator';
import CustomerRiskBadge, { isCustomerHighRisk } from '../../../components/technician/CustomerRiskBadge';
import { useOptionalOrderSession } from '../runtime/OrderSessionProvider';

/** Top of the technician's order screens: the "high-risk customer" label of the order being worked on, if the server set it. */
export default function TechnicianCustomerRiskNotice() {
  const snapshot = useOptionalOrderSession()?.snapshot;
  const order = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  if (snapshot?.key.role !== 'technician' || !order || isHistoricalOrder(order) || order.id !== snapshot.key.serviceOrderId) return null;
  const highRisk = isCustomerHighRisk(order);
  // Only while the order is being worked on; once over, the money is on the invoice or with the manager.
  const guarantee = ['COMPLETED', 'CANCELLED'].includes(order.status) ? {} : readTechnicianGuarantee(order);
  if (!highRisk && !guarantee.guaranteeStatus) return null;
  return <>
    {highRisk ? <CustomerRiskBadge context="order" testID="order-customer-risk-badge" /> : null}
    <GuaranteeIndicator value={guarantee} highRisk={highRisk} testID="order-guarantee-indicator" />
  </>;
}
