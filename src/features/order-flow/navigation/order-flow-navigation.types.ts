import type { CustomerTaskId, TechnicianTaskId } from '../domain/order-session.types';

export type CustomerOrderFlowParamList = {
  OrderTask: { taskId?: CustomerTaskId } | undefined;
  OrderInformation: undefined;
  OrderProgressHistory: undefined;
  EvidenceGallery: undefined;
  /** The installed parts of the order, read-only. */
  InstalledParts: undefined;
  /** Read-only record of one installed part, opened from the lists of installed parts. */
  InstalledPartDetail: { declarationId: string };
  EvidenceViewer: { evidenceId: string };
  InvoiceDetail: undefined;
  ProposalDetail: { proposalId?: string } | undefined;
  /** Manual C09a wallet payment. Focused screen; never an automatic OrderTask taskId. */
  WalletPayment: undefined;
  /** Manual handover review. Lets the customer inspect handover before paying; never an automatic OrderTask taskId. */
  HandoverReview: undefined;
  CustomerReview: undefined;
  CustomerWarranty: { returnTab?: string } | undefined;
  WarrantyClaimCreate: { returnTab?: string } | undefined;
  SupportCases: undefined;
  SupportCreate: undefined;
  SupportCaseDetail: { caseId: string };
  /** "Nhắn hỗ trợ": the reader's own thread with FixHome on one support case. */
  SupportCaseChat: { caseId: string };
  OrderException: undefined;
};

export type TechnicianOrderFlowParamList = Omit<CustomerOrderFlowParamList, 'OrderTask' | 'CustomerReview' | 'CustomerWarranty' | 'WarrantyClaimCreate'> & {
  OrderTask: { taskId?: TechnicianTaskId } | undefined;
  /** Manual T04 arrival verification. Distinct route, never an automatic OrderTask taskId. */
  ArrivalCheckIn: undefined;
  /**
   * Manual BEFORE capture used from TR recovery while Backend is still EN_ROUTE.
   * Hosts the same frozen-guarded capture UI; never an automatic OrderTask taskId.
   */
  BeforeCapture: undefined;
  PersonalOrderNotes: undefined;
  /** What the customer wrote when asking for the repair. */
  /** The technician tells the customer of the next order that it will be late; the customer decides. */
  DelayReport: undefined;
  /** "Báo cáo vấn đề sửa chữa": stop the work on this device, or ask the manager for help (web CannotContinueDialog). */
  CannotContinue: undefined;
  ExtraProposal: { proposalId?: string; costId?: string; capturedAfter?: boolean } | undefined;
  HandoverPartsUpdate: { proposalId?: string } | undefined;
  ExtraWaiting: undefined;
  /** Navigation-only continuation of the base scope while extras await approval. */
  RepairWorkspace: undefined;
  /** Manual T13 AFTER capture. Distinct route, never an automatic OrderTask taskId. */
  AfterEvidence: { fromProposal?: boolean; proposalId?: string } | undefined;
  /** Part installation records (before/new/installed/receipt photos, serial, disposition). */
  PartRecords: undefined;
  /** One part's record, opened from the PartRecords list. */
  PartRecordDetail: { declarationId: string };
  /** Manual T14 completion request. Distinct route, never an automatic OrderTask taskId. */
  CompletionRequest: undefined;
  /** Manual T15a cash declaration. Distinct route, never an automatic OrderTask taskId. */
  CashDeclaration: undefined;
  TechnicianWarrantyInbox: undefined;
  TechnicianWarrantyTask: { claimId: string };
  TechnicianWarrantyStep: { claimId: string };
  TechnicianWarrantyDetail: { claimId: string };
  TechnicianOrderWarranty: { serviceOrderId: string };
};
