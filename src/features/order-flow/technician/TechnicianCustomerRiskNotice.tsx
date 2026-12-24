import React from 'react';
import { isHistoricalOrder } from '../../../api/orders.api';
import CustomerRiskBadge, { isCustomerHighRisk } from '../../../components/technician/CustomerRiskBadge';
import { useOptionalOrderSession } from '../runtime/OrderSessionProvider';

/** Top of the technician's order screens: the "high-risk customer" label of the order being worked on, if the server set it. */
export default function TechnicianCustomerRiskNotice() {
  const snapshot = useOptionalOrderSession()?.snapshot;
  const order = snapshot?.order.status === 'ready' ? snapshot.order.data : null;
  if (snapshot?.key.role !== 'technician' || !order || isHistoricalOrder(order) || order.id !== snapshot.key.serviceOrderId) return null;
  if (!isCustomerHighRisk(order)) return null;
  return <CustomerRiskBadge context="order" testID="order-customer-risk-badge" />;
}
