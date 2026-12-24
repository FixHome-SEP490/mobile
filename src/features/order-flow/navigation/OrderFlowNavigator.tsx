import React, { useCallback, useEffect, useRef } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { useReduceMotion } from '../../../hooks/useReduceMotion';
import { useLiveRefresh } from '../../../hooks/useLiveRefresh';
import { useOrderSession } from '../runtime/OrderSessionProvider';
import { clearApiCache } from '../../../api/client';
import { showExtraCostDecision } from '../runtime/extra-cost-decision-notice';
import { isHistoricalOrder } from '../../../api/orders.api';
import { AWAITING_DECISION_POLL_MS, awaitingAutoStart } from './awaiting-auto-start';
import type { CustomerOrderFlowParamList, TechnicianOrderFlowParamList } from './order-flow-navigation.types';
import OrderTaskScreen from '../shared/OrderTaskScreen';
import { CustomerOrderContextProvider } from '../customer/CustomerOrderContext';
import ArrivalCheckInScreen from '../technician/ArrivalCheckInScreen';
import BeforeEvidenceScreen from '../technician/BeforeEvidenceScreen';
import OrderInformationScreen from '../shared/OrderInformationScreen';
import OrderProgressHistoryScreen from '../shared/OrderProgressHistoryScreen';
import EvidenceGalleryScreen from '../shared/EvidenceGalleryScreen';
import InstalledPartDetailScreen from '../shared/InstalledPartDetailScreen';
import InstalledPartsScreen from '../shared/InstalledPartsScreen';
import EvidenceViewerScreen from '../shared/EvidenceViewerScreen';
import InvoiceDetailScreen from '../shared/InvoiceDetailScreen';
import ProposalDetailScreen from '../shared/ProposalDetailScreen';
import PersonalOrderNotesScreen from '../shared/PersonalOrderNotesScreen';
import ExtraProposalScreen from '../technician/ExtraProposalScreen';
import HandoverPartsUpdateScreen from '../technician/HandoverPartsUpdateScreen';
import DelayReportScreen from '../technician/DelayReportScreen';
import CannotContinueScreen from '../technician/CannotContinueScreen';
import ExtraWaitingScreen from '../technician/ExtraWaitingScreen';
import RepairWorkspaceScreen from '../technician/RepairWorkspaceScreen';
import WalletPaymentScreen from '../customer/WalletPaymentScreen';
import HandoverReviewScreen from '../customer/HandoverReviewScreen';
import AfterEvidenceScreen from '../technician/AfterEvidenceScreen';
import PartRecordsScreen, { PartRecordDetailScreen } from '../technician/PartRecordsScreen';
import CompletionRequestScreen from '../technician/CompletionRequestScreen';
import CashDeclarationScreen from '../technician/CashDeclarationScreen';
import OrderExceptionScreen from '../shared/OrderExceptionScreen';
import { CustomerReviewScreen, CustomerWarrantyScreen, WarrantyClaimCreateScreen } from '../aftercare/CustomerAftercareScreens';
import { SupportCaseListScreen, SupportCaseCreateScreen, SupportCaseDetailScreen } from '../aftercare/SupportCaseScreens';
import SupportChatScreen from '../aftercare/SupportChatScreen';
import { TechnicianWarrantyInboxScreen, TechnicianWarrantyDetailScreen, TechnicianWarrantyStepScreen, TechnicianWarrantyTaskScreen } from '../technician/TechnicianWarrantyScreens';
import TechnicianOrderWarrantyScreen from '../technician/TechnicianOrderWarrantyScreen';

const CustomerStack = createNativeStackNavigator<CustomerOrderFlowParamList>();
const TechnicianStack = createNativeStackNavigator<TechnicianOrderFlowParamList>();

// Module-level on purpose: an inline render callback is a new component type on every render, which remounts
// the task screen and drops its confirm draft and in-flight command whenever a parent re-renders.
const CustomerTask = () => <OrderTaskScreen role="customer" />;
const TechnicianTask = () => <OrderTaskScreen role="technician" />;

function Screens({ Stack, role, reduceMotion }: { Stack: { Navigator: React.ComponentType<any>; Screen: React.ComponentType<any> }; role: 'customer' | 'technician'; reduceMotion: boolean }) {
  return <Stack.Navigator initialRouteName="OrderTask" screenOptions={{ headerShown: false, animation: reduceMotion ? 'none' : 'slide_from_right' }}>
    <Stack.Screen name="OrderTask" component={role === 'customer' ? CustomerTask : TechnicianTask} />
    <Stack.Screen name="OrderInformation" component={OrderInformationScreen} />
    <Stack.Screen name="OrderProgressHistory" component={OrderProgressHistoryScreen} />
    <Stack.Screen name="EvidenceGallery" component={EvidenceGalleryScreen} />
    <Stack.Screen name="InstalledParts" component={InstalledPartsScreen} />
    <Stack.Screen name="InstalledPartDetail" component={InstalledPartDetailScreen} />
    <Stack.Screen name="EvidenceViewer" component={EvidenceViewerScreen} />
    <Stack.Screen name="InvoiceDetail" component={InvoiceDetailScreen} />
    <Stack.Screen name="ProposalDetail" component={ProposalDetailScreen} />
    <Stack.Screen name="SupportCases" component={SupportCaseListScreen} />
    <Stack.Screen name="SupportCreate" component={SupportCaseCreateScreen} />
    <Stack.Screen name="SupportCaseDetail" component={SupportCaseDetailScreen} />
    <Stack.Screen name="SupportCaseChat" component={SupportChatScreen} />
    <Stack.Screen name="OrderException" component={OrderExceptionScreen} />
    {role === 'technician' && <Stack.Screen name="ArrivalCheckIn" component={ArrivalCheckInScreen} />}
    {role === 'technician' && <Stack.Screen name="BeforeCapture" component={BeforeEvidenceScreen} />}
    {role === 'technician' && <Stack.Screen name="PersonalOrderNotes" component={PersonalOrderNotesScreen} />}
    {role === 'technician' && <Stack.Screen name="DelayReport" component={DelayReportScreen} />}
    {role === 'technician' && <Stack.Screen name="CannotContinue" component={CannotContinueScreen} />}
    {role === 'technician' && <Stack.Screen name="ExtraProposal" component={ExtraProposalScreen} />}
    {role === 'technician' && <Stack.Screen name="HandoverPartsUpdate" component={HandoverPartsUpdateScreen} />}
    {role === 'technician' && <Stack.Screen name="ExtraWaiting" component={ExtraWaitingScreen} />}
    {role === 'technician' && <Stack.Screen name="RepairWorkspace" component={RepairWorkspaceScreen} />}
    {role === 'technician' && <Stack.Screen name="AfterEvidence" component={AfterEvidenceScreen} />}
    {role === 'technician' && <Stack.Screen name="PartRecords" component={PartRecordsScreen} />}
    {role === 'technician' && <Stack.Screen name="PartRecordDetail" component={PartRecordDetailScreen} />}
    {role === 'technician' && <Stack.Screen name="CompletionRequest" component={CompletionRequestScreen} />}
    {role === 'technician' && <Stack.Screen name="CashDeclaration" component={CashDeclarationScreen} />}
    {role === 'customer' && <Stack.Screen name="WalletPayment" component={WalletPaymentScreen} />}
    {role === 'customer' && <Stack.Screen name="HandoverReview" component={HandoverReviewScreen} />}
    {role === 'customer' && <Stack.Screen name="CustomerReview" component={CustomerReviewScreen} />}
    {role === 'customer' && <Stack.Screen name="CustomerWarranty" component={CustomerWarrantyScreen} />}
    {role === 'customer' && <Stack.Screen name="WarrantyClaimCreate" component={WarrantyClaimCreateScreen} />}
    {role === 'technician' && <Stack.Screen name="TechnicianWarrantyInbox" component={TechnicianWarrantyInboxScreen} />}
    {role === 'technician' && <Stack.Screen name="TechnicianWarrantyTask" component={TechnicianWarrantyTaskScreen} />}
    {role === 'technician' && <Stack.Screen name="TechnicianWarrantyStep" component={TechnicianWarrantyStepScreen} />}
    {role === 'technician' && <Stack.Screen name="TechnicianWarrantyDetail" component={TechnicianWarrantyDetailScreen} />}
    {role === 'technician' && <Stack.Screen name="TechnicianOrderWarranty" component={TechnicianOrderWarrantyScreen} />}
  </Stack.Navigator>;
}

// Orders update by themselves: a server push for this order (or the 15 s poll while the socket is down) re-reads it.
// A re-read drops the order to 'loading', which would make a command that is still verifying its own result
// give up as unknown, so while a command is pending the read waits and runs once the command has settled.
function LiveOrderRefresh() {
  const { key, snapshot, refresh } = useOrderSession();
  // A re-read of an order that is already on screen is quiet (it keeps the data and drops no draft), so only an order still loading waits for its command.
  // Holding on every unresolved command left the page stale until a manual refresh whenever one marker stayed open.
  const pending = snapshot?.pendingIntent === true && snapshot.order.status !== 'ready';
  const pendingRef = useRef(pending);
  const missed = useRef(false);
  const refreshRef = useRef(refresh);
  useEffect(() => { refreshRef.current = refresh; });
  const firstFocus = useRef(true);
  useFocusEffect(useCallback(() => {
    if (firstFocus.current) { firstFocus.current = false; return; }
    if (pendingRef.current) missed.current = true; else void refreshRef.current('focus');
  }, []));
  useEffect(() => {
    pendingRef.current = pending;
    if (!pending && missed.current) { missed.current = false; void refresh('live'); }
  }, [pending, refresh]);
  useLiveRefresh(['order:updated'], () => {
    if (pendingRef.current) missed.current = true; else void refresh('live');
  }, event => !event.payload.serviceOrderId || event.payload.serviceOrderId === key?.serviceOrderId, { pollMs: 15_000 });
  // The customer decided an extra cost: the screen the technician is working on says so (ExtraCostDecisionBanner), not only the bell.
  useLiveRefresh(['notification:new'], (batch) => {
    for (const { payload } of batch.events) {
      if (!key) continue;
      showExtraCostDecision({ id: String(payload.id ?? ''), orderId: key.serviceOrderId, approved: payload.type === 'ADDITIONAL_COST_APPROVED' });
    }
  }, event => key?.role === 'technician' && event.payload.referenceId === key.serviceOrderId
    && ['ADDITIONAL_COST_APPROVED', 'ADDITIONAL_COST_REJECTED'].includes(String(event.payload.type)));
  // M-11: waiting on site for the quotation decision; read the order again on a short interval, past the 30 s GET cache.
  const waitingStart = awaitingAutoStart(snapshot);
  useEffect(() => {
    if (!waitingStart) return;
    const timer = setInterval(() => {
      if (pendingRef.current) return;
      clearApiCache();
      void refreshRef.current('live');
    }, AWAITING_DECISION_POLL_MS);
    return () => clearInterval(timer);
  }, [waitingStart, key?.serviceOrderId]);
  // PO 20/11/2026: the technician waits on site for a service manager to confirm the check-in face; read the order again on a short interval.
  const waitingFace = snapshot?.order.status === 'ready' && !isHistoricalOrder(snapshot.order.data) && snapshot.order.data.checkinFaceReview?.status === 'pending';
  useEffect(() => {
    if (!waitingFace) return;
    const timer = setInterval(() => {
      if (pendingRef.current) return;
      clearApiCache();
      void refreshRef.current('live');
    }, AWAITING_DECISION_POLL_MS);
    return () => clearInterval(timer);
  }, [waitingFace, key?.serviceOrderId]);
  return null;
}

export default function OrderFlowNavigator({ role }: { role: 'customer' | 'technician' }) {
  const reduceMotion = useReduceMotion(true);
  return <>
    <LiveOrderRefresh />
    {role === 'customer'
      ? <CustomerOrderContextProvider><Screens Stack={CustomerStack} role={role} reduceMotion={reduceMotion} /></CustomerOrderContextProvider>
      : <Screens Stack={TechnicianStack} role={role} reduceMotion={reduceMotion} />}
  </>;
}
