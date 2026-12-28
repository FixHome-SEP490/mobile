// src/types/navigation.types.ts
import type { NavigatorScreenParams } from '@react-navigation/native';
import type { OtpChannel } from './auth.types';
/** The description, assistant session and uploaded chat media a manual service pick keeps (AI unavailable: booking must not lose them). */
export type BookingCarry = {
  description?: string;
  aiSessionId?: string;
  attachmentUploadIds?: { uploadId: string; kind: 'image' | 'video'; previewUri?: string }[];
};

export type RootStackParamList = {
  Auth: NavigatorScreenParams<AuthStackParamList> | undefined;
  CustomerRoleChoice: undefined;
  CustomerOnboarding: undefined;
  CustomerGuestHome: undefined;
  PublicOrderTracking: undefined;
  CustomerMain: undefined;
  TechnicianMain: { screen?: 'Home' | 'Invitations' | 'Jobs' | 'Notifications' | 'Profile'; params?: { mode?: 'warranty' | 'visits' } } | undefined;
  /** `carry`: what the customer already told the assistant, handed on to the booking form of the service they pick by hand. */
  CustomerServices: { query?: string; categoryCode?: string; serviceCode?: string; serviceAlias?: string; carry?: BookingCarry } | undefined;
  CustomerServiceDetail: { serviceId: string; carry?: BookingCarry };
  /**
   * The booking flow. `prefill` is how the assistant hands a customer over:
   * chat itself never creates a booking, it only carries the service across.
   */
  CustomerAIDiagnosis:
    | {
        prefill?: {
          serviceId?: string | null;
          serviceCode?: string;
          serviceName?: string;
          description?: string;
          /** Assistant session; the technician who accepts gets a summary of it. */
          aiSessionId?: string;
          /** Photos and videos sent in the assistant chat, already uploaded, for the technician (PO 18/10/2026). */
          attachmentUploadIds?: { uploadId: string; kind: 'image' | 'video'; previewUri?: string }[];
        };
      }
    | undefined;
  /**
   * The assistant. Opened empty from the tab bar, or carrying a first message
   * when the customer came from the diagnosis screen with photos to look at.
   */
  CustomerAIChat:
    | {
        initialDescription?: string;
        /** Data URIs, at most three. */
        initialImages?: string[];
      }
    | undefined;
  CustomerBookingCreate:
    | {
        /** Open with the saved draft filled in (the draft banner's "Tiếp tục đặt"). */
        resumeDraft?: boolean;
        /** Id of a draft FixHome prepared: the form is filled from the server and confirming only accepts that draft. */
        assistedDraft?: string;
        prefill?: {
          serviceId?: string | null;
          serviceCode?: string;
          serviceName?: string;
          description?: string;
          /** Assistant session; the technician who accepts gets a summary of it. */
          aiSessionId?: string;
          /** Photos and videos sent in the assistant chat, already uploaded, for the technician (PO 18/10/2026). */
          attachmentUploadIds?: { uploadId: string; kind: 'image' | 'video'; previewUri?: string }[];
          /** Two or three appliances the assistant advised on, each with its service and the photos already uploaded; the first is Máy 1. */
          devices?: { serviceId: string; description: string; photos?: { uploadId: string; uri: string; name: string; type: 'image/jpeg' }[] }[];
        };
      }
    | undefined;
  /**
   * `rebooked: 'choose'` after "Đặt lại thợ" when the former technician was not free.
   * `released: true` when the technician stepped off the order because the previous job overran (BE 20/10/2026).
   */
  CustomerMatching: { bookingId: string; rebooked?: 'choose'; released?: true; visitGroupId?: string };
  CustomerVisit: { visitGroupId: string };
  /** Book again the devices of a visit that could not be repaired; the first id anchors the server draft. */
  CustomerFailedRepairRebook: { sourceBookingIds: string[] };
  /** Book again a job a manager closed; `bookingId` anchors the server draft. */
  /** `sourceBookingIds` (first = `bookingId`) picks some of the stopped devices of a visit; without it the server offers all of them. */
  CustomerInterruptionRebook: { bookingId: string; sourceBookingIds?: string[] };
  /** Several devices in one visit; `prefill.devices` are the assistant's suggestions, each still checked and saved by the customer. */
  CustomerVisitCreate: { prefill?: { aiSessionId?: string; devices: { serviceId: string; description: string; photos?: { uploadId: string; uri: string; name: string; type: 'image/jpeg' }[] }[] } } | undefined;
  /**
   * `rebooked: 'invited'` after "Đặt lại thợ" when the former technician was invited.
   * `released: true` when opened from the `TECHNICIAN_RELEASED` notification.
   */
  CustomerBookingDetail: { bookingId: string; rebooked?: 'invited'; released?: true };
  /** `screen` opens a Customer OrderFlow child directly (e.g. the warranty list from the Warranties tab). */
  CustomerOrderDetail: { serviceOrderId: string; screen?: 'CustomerWarranty' | 'SupportCaseDetail'; params?: { caseId: string } };
  CustomerRepairHistory: undefined;
  CustomerWarranties: { orderId?: string } | undefined;
  /** One warranty claim on its own screen, not inside the order. */
  CustomerWarrantyClaimDetail: { claimId: string };
  CustomerSecurity: undefined;
  /** Customer-only FixHome wallet (overview + top-up). No Technician equivalent at this route. */
  CustomerWallet: { topUpAmount?: number } | undefined;
  CustomerVouchers: undefined;
  /** Customer-only identity verification; never exposed to guests or Technicians. */
  CustomerKyc: undefined;
  /** Customer-only bank account, withdrawal confirmation, and paged history. */
  CustomerWithdraw: undefined;
  /** `screen` opens a Technician OrderFlow child directly (e.g. the parts screen from a warranty). */
  TechnicianOrderDetail: { serviceOrderId: string; screen?: 'SupportCaseDetail'; params?: { from?: 'warranty' } | { caseId: string } };
  /** Internal M2 reader preview, registered only in __DEV__; role comes from authenticated state. */
  OrderFlowDevPreview: { serviceOrderId: string; screen?: 'CustomerWarranty' };
  /** Internal M7 entry points, registered only in __DEV__; IDs still pass through production ownership checks. */
  M7AftercareDevPreview: undefined;
  BookingAftercareDevPreview: { bookingId: string };
  TechnicianWarrantyDevPreview: { claimId?: string };
  TechnicianWarrantyInbox: undefined;
  TechnicianWarrantyTask: { claimId: string };
  TechnicianWarrantyStep: { claimId: string };
  TechnicianWarrantyDetail: { claimId: string };
  WarrantyPartRecords: { claimId: string; role: 'customer' | 'technician' };
  CustomerWarrantyDetail: { claimId: string };
  WarrantyProof: { claimId: string };
  TechnicianOrderWarranty: { serviceOrderId: string };
  /** `fromOnboarding`: opened from step 2 of the registration wizard, so the header shows the step. */
  TechnicianKyc: { fromOnboarding?: boolean } | undefined;
  TechnicianOnboarding: undefined;
  TechnicianOfficeVisit: undefined;
  /** V3 C: dừng hợp tác, biên nhận và xin quay lại. */
  TechnicianCooperation: undefined;
  TechnicianWallet: undefined;
  TechnicianReviews: undefined;
  TechnicianSchedule: undefined;
  TechnicianServiceAreas: undefined;
  TechnicianSkills: undefined;
  TechnicianEvidence: undefined;
  TechnicianEarnings: undefined;
  TechnicianNotifications: undefined;
  /** One support case opened by id alone (notification, follow-up); reads only GET /support/cases/mine/:id (V3 S13). */
  /** `notice`: the case was just sent from a form (N01/L03), so the screen says how it went. */
  SupportCaseStandalone: { caseId: string; notice?: 'created' | 'replayed' | 'reused' };
  /** N01: a general support request; `category` prefilled when it follows a closed general case. */
  SupportGeneralCreate: { category?: import('../api/support-cases.api').SupportGeneralCategory } | undefined;
  /** D2: the customer reviews and accepts a booking draft FixHome prepared in a support case. */
  AssistedBookingConfirm: { draftId: string };
  /** L03: a technician's appeal about a cancelled order he no longer handles. */
  TechnicianHistoricalAppeal: { serviceOrderId: string; orderCode?: string };
  /** The reader's support chat of one case, reachable outside the order stack (same screen as inside it). */
  SupportCaseChat: { caseId: string };
  /** `tab: 'support'` opens "Hỗ trợ FixHome" (N01); otherwise the order conversations. */
  ChatList: { tab?: 'orders' | 'support' } | undefined;
  ChatThread: {
    conversationId: string;
    counterpartName: string;
    serviceName?: string;
  };
};

export type AuthStackParamList = {
  /** intendedRole: came from "Tôi là kỹ thuật viên", so "Đăng ký" opens with that role picked. */
  Login: { intendedRole?: 'customer' | 'technician' } | undefined;
  Register: { role?: 'customer' | 'technician' } | undefined;
  /** resendCooldown: số giây máy chủ còn chặn gửi mã mới (đã gửi mã trong 60 giây trước). */
  VerifyRegisterOtp: { email: string; channel?: OtpChannel; resendCooldown?: number };
  ForgotPassword: undefined;
  /** resendCooldown: số giây còn phải chờ trước khi gửi lại mã (mặc định 60). */
  ResetPassword: { email: string; resendCooldown?: number };
};

export type CustomerTabParamList = {
  Home: undefined;
  Bookings: undefined;
  Notifications: undefined;
  Profile: undefined;
};

export type TechnicianTabParamList = {
  Home: undefined;
  Invitations: undefined;
  Jobs: { mode?: 'warranty' | 'visits' } | undefined;
  Notifications: undefined;
  Profile: undefined;
};
