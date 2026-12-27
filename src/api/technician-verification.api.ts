// src/api/technician-verification.api.ts
import apiClient from './client';

export type VerificationStatus = 'PENDING' | 'VERIFIED' | 'REJECTED';

export type KycDocumentType = 'citizen_id_front' | 'citizen_id_back' | 'face_photo' | 'certificate';
export type KycMimeType = 'image/jpeg' | 'image/png' | 'image/webp';

export interface MyVerificationDocument {
  documentType: string;
  fileName: string;
}

export interface MyVerification {
  id: string;
  status: VerificationStatus;
  submittedAt: string;
  rejectionReason: string | null;
  documents: MyVerificationDocument[];
}

export interface KycUploadSlot {
  storageObjectPath: string;
  uploadUrl: string;
  token: string;
}

export interface SubmitDocumentPayload {
  documentType: KycDocumentType;
  storageObjectPath: string;
  fileName: string;
  fileSize: number;
  mimeType: KycMimeType;
}

function unwrap<T>(payload: { data: T } | T): T {
  if (payload && typeof payload === 'object' && 'data' in payload) {
    return (payload as { data: T }).data;
  }
  return payload as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeStatus(value: unknown): VerificationStatus {
  switch (String(value ?? '').toUpperCase()) {
    case 'PENDING':
      return 'PENDING';
    case 'APPROVED':
    case 'VERIFIED':
      return 'VERIFIED';
    case 'REJECTED':
      return 'REJECTED';
    default:
      throw new Error('Backend returned an unsupported verification status.');
  }
}

function normalizeDocument(payload: unknown): MyVerificationDocument {
  const document = isRecord(payload) ? payload : {};
  return {
    documentType: String(document.documentType ?? 'other'),
    fileName: String(document.fileName ?? ''),
  };
}

function normalizeVerification(payload: unknown): MyVerification {
  const verification = isRecord(payload) ? payload : {};
  return {
    id: String(verification.id ?? ''),
    status: normalizeStatus(verification.status),
    submittedAt: String(verification.submittedAt ?? ''),
    rejectionReason:
      verification.rejectionReason == null ? null : String(verification.rejectionReason),
    documents: Array.isArray(verification.documents)
      ? verification.documents.map(normalizeDocument)
      : [],
  };
}

const UPLOAD_ATTEMPTS = 3;
const UPLOAD_TIMEOUT_MS = 60_000;

/** Night 27/12: the person never sees the storage HTTP code; it stays on the error as `status` for the code that needs it. */
const UPLOAD_REFUSED_MESSAGE = 'Tải ảnh lên không thành công. Vui lòng thử lại.';

type PutResult = { ok: true } | { ok: false; retry: boolean; message: string; body: string; status?: number };

function putOnce(uploadUrl: string, mimeType: KycMimeType, uri: string): Promise<PutResult> {
  return new Promise((resolve) => {
    const xhr = new XMLHttpRequest();
    xhr.open('PUT', uploadUrl, true);
    xhr.timeout = UPLOAD_TIMEOUT_MS;
    xhr.setRequestHeader('Content-Type', mimeType);
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) return resolve({ ok: true });
      resolve({ ok: false, retry: xhr.status >= 500, message: UPLOAD_REFUSED_MESSAGE, body: String(xhr.responseText ?? ''), status: xhr.status });
    };
    xhr.onerror = () => resolve({ ok: false, retry: true, message: 'Tải ảnh lên thất bại (lỗi mạng).', body: '' });
    xhr.ontimeout = () => resolve({ ok: false, retry: true, message: 'Tải ảnh lên quá lâu, mạng đang yếu. Vui lòng thử lại.', body: '' });
    xhr.send({ uri, type: mimeType, name: 'upload' } as unknown as Blob);
  });
}

export const technicianVerificationApi = {
  async getMyVerification(): Promise<MyVerification | null> {
    const res = await apiClient.get<{ data: unknown } | unknown>('/technicians/me/verification');
    const data = unwrap(res.data as { data: unknown });
    return data == null ? null : normalizeVerification(data);
  },

  async requestUploadUrl(mimeType: KycMimeType): Promise<KycUploadSlot> {
    const res = await apiClient.post<{ data: unknown } | unknown>(
      '/technicians/me/verification/documents/upload-url',
      { mimeType },
    );
    const slot = unwrap(res.data as { data: unknown });
    const record = isRecord(slot) ? slot : {};
    return {
      storageObjectPath: String(record.storageObjectPath ?? ''),
      uploadUrl: String(record.uploadUrl ?? ''),
      token: String(record.token ?? ''),
    };
  },

  /** Uploads raw bytes straight to Supabase Storage. Deliberately bypasses
   * apiClient: this is a different origin and must not carry our backend JWT.
   *
   * Uses XMLHttpRequest instead of fetch+blob because React Native's
   * fetch-blob polyfill produces empty/malformed bodies on iOS, causing 400s. */
  async uploadToSignedUrl(
    uploadUrl: string,
    mimeType: KycMimeType,
    file: { uri: string },
  ): Promise<void> {
    // A phone hotspot drops or stalls requests: give each try a deadline and retry network/5xx failures.
    for (let attempt = 1; ; attempt++) {
      const result = await putOnce(uploadUrl, mimeType, file.uri);
      if (result.ok) return;
      // The first try may have stored the file even though the answer was lost: "already exists" on a retry is success.
      if (attempt > 1 && /already exists|duplicate/i.test(result.body)) return;
      if (!result.retry || attempt >= UPLOAD_ATTEMPTS) throw Object.assign(new Error(result.message), result.status ? { status: result.status } : {});
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  },

  async submit(documents: SubmitDocumentPayload[]): Promise<MyVerification> {
    const res = await apiClient.post<{ data: unknown } | unknown>('/technicians/me/verification', {
      documents,
    });
    return normalizeVerification(unwrap(res.data as { data: unknown }));
  },
};
