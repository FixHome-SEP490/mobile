import {
  inferCustomerKycMimeType,
  isKycValidationRefusal,
  kycDateOfBirthDisplay,
  kycDateOfBirthIso,
  normalizeCitizenIdInput,
  validateCustomerKycDocuments,
  validateCustomerKycForm,
  validateVnDateOfBirth,
  type CustomerKycFormValues,
  type UploadedCustomerKycDocument,
} from './customer-kyc.validation';

const today = { year: 2026, month: 10, day: 17 };
const validForm: CustomerKycFormValues = {
  fullName: 'Nguyễn Văn An',
  dateOfBirth: '1995-06-15',
  gender: 'male',
  citizenIdNumber: '079123456789',
  address: '12 Nguyễn Trãi, Quận 1',
};

describe('Vietnam customer KYC validation', () => {
  it('requires a real date from 1900 and age 18 on Vietnam calendar date', () => {
    expect(validateVnDateOfBirth('2008-10-17', today)).toBeNull();
    expect(validateVnDateOfBirth('2008-10-18', today)).not.toBeNull();
    // Bug 418 (rule changed): more than 120 years old is a typing mistake, so 1900 no longer passes in 2026.
    expect(validateVnDateOfBirth('1900-01-01', today)).not.toBeNull();
    expect(validateVnDateOfBirth('1905-10-18', today)).toBeNull();
    expect(validateVnDateOfBirth('1905-10-17', today)).not.toBeNull();
    expect(validateVnDateOfBirth('1899-12-31', today)).not.toBeNull();
    expect(validateVnDateOfBirth('2000-02-29', today)).toBeNull();
    expect(validateVnDateOfBirth('1900-02-29', today)).not.toBeNull();
    expect(validateVnDateOfBirth('2026-13-01', today)).not.toBeNull();
  });

  it('bug 438: accepts the birth date typed as on the card (25/08/1990) and sends 1990-08-25', () => {
    expect(validateVnDateOfBirth('15/06/1995', today)).toBeNull();
    expect(validateVnDateOfBirth('31/02/1995', today)).not.toBeNull();
    expect(validateVnDateOfBirth('1995/06/15', today)).not.toBeNull();
    expect(kycDateOfBirthIso('15/06/1995')).toBe('1995-06-15');
    expect(kycDateOfBirthIso(' 1995-06-15 ')).toBe('1995-06-15');
    expect(kycDateOfBirthDisplay('1995-06-15')).toBe('15/06/1995');
    expect(validateCustomerKycForm({ ...validForm, dateOfBirth: '15/06/1995' }, today)).toEqual({});
  });

  it('bug 418/438: spaces in the CCCD are dropped as typed; an address of only emoji is refused', () => {
    expect(normalizeCitizenIdInput('079 1234 56789')).toBe('079123456789');
    expect(validateCustomerKycForm({ ...validForm, address: '😀😀😀😀😀' }, today).address).toMatch(/chữ hoặc số/);
  });

  it('validates required identity fields without coercing CCCD digits', () => {
    expect(validateCustomerKycForm(validForm, today)).toEqual({});
    expect(validateCustomerKycForm({ ...validForm, citizenIdNumber: '079 123456789' }, today).citizenIdNumber).toBeTruthy();
    expect(validateCustomerKycForm({ ...validForm, gender: 'UNSPECIFIED' as never }, today).gender).toBeTruthy();
    // The Backend Gender enum is lowercase, an uppercase value would be refused with HTTP 400.
    expect(validateCustomerKycForm({ ...validForm, gender: 'MALE' as never }, today).gender).toBeTruthy();
    expect(validateCustomerKycForm({ ...validForm, gender: 'female' }, today)).toEqual({});
    expect(validateCustomerKycForm({ ...validForm, fullName: 'A' }, today).fullName).toBeTruthy();
    expect(validateCustomerKycForm({ ...validForm, address: '1234' }, today).address).toBeTruthy();
    expect(validateCustomerKycForm({ ...validForm, dateOfBirth: '2008-10-18' }, today).dateOfBirth).toBeTruthy();
  });

  it('requires MIME and filename extension to agree for JPEG, PNG, and WEBP', () => {
    expect(inferCustomerKycMimeType('image/jpeg', 'file:///cccd.jpg')).toBe('image/jpeg');
    expect(inferCustomerKycMimeType('image/jpeg', 'file:///cccd.jpeg')).toBe('image/jpeg');
    expect(inferCustomerKycMimeType('image/png', 'file:///cccd.png')).toBe('image/png');
    expect(inferCustomerKycMimeType('image/webp', 'file:///cccd.webp')).toBe('image/webp');
    expect(inferCustomerKycMimeType('image/jpeg', 'file:///cccd.png')).toBeNull();
    expect(inferCustomerKycMimeType('image/gif', 'file:///cccd.gif')).toBeNull();
    expect(inferCustomerKycMimeType(undefined, 'file:///cccd.jpg')).toBe('image/jpeg');
  });

  it('requires exactly two distinct customer-owned paths with matching metadata and size', () => {
    const front: UploadedCustomerKycDocument = {
      documentType: 'citizen_id_front', storageObjectPath: 'kyc/customer-1/front.jpg',
      fileName: 'cccd-mat-truoc.jpg', fileSize: 1, mimeType: 'image/jpeg',
    };
    const back: UploadedCustomerKycDocument = {
      documentType: 'citizen_id_back', storageObjectPath: 'kyc/customer-1/back.webp',
      fileName: 'cccd-mat-sau.webp', fileSize: 10 * 1024 * 1024, mimeType: 'image/webp',
    };
    expect(validateCustomerKycDocuments([front, back], 'customer-1')).toBeNull();
    expect(validateCustomerKycDocuments([front], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, documentType: front.documentType }], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, storageObjectPath: front.storageObjectPath }], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, storageObjectPath: 'kyc/customer-2/back.webp' }], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, storageObjectPath: 'kyc/customer-1/../other.webp' }], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, fileName: 'back.png' }], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, fileSize: 0 }], 'customer-1')).not.toBeNull();
    expect(validateCustomerKycDocuments([front, { ...back, fileSize: 10 * 1024 * 1024 + 1 }], 'customer-1')).not.toBeNull();
  });

  it('applies the server name and address character rules (bug 398)', () => {
    const base = { fullName: 'Nguyễn Văn An', dateOfBirth: '1995-06-15', gender: 'male' as const, citizenIdNumber: '079123456789', address: '12 Nguyễn Trãi, Q.1 (lầu 2) #3' };

    expect(validateCustomerKycForm(base, today)).toEqual({});
    expect(validateCustomerKycForm({ ...base, fullName: 'Nguyễn Văn 2' }, today).fullName).toBeTruthy();
    expect(validateCustomerKycForm({ ...base, fullName: 'An 😀' }, today).fullName).toBeTruthy();
    expect(validateCustomerKycForm({ ...base, fullName: "Lê Thị O'Hara-Ngọc" }, today).fullName).toBeUndefined();
    expect(validateCustomerKycForm({ ...base, address: '12 Nguyễn Trãi 🏠' }, today).address).toBeTruthy();
    expect(validateCustomerKycForm({ ...base, address: '-- Nguyễn Trãi' }, today).address).toBeTruthy();
    expect(validateCustomerKycForm({ ...base, address: 'Nhà @ 12' }, today).address).toBeTruthy();
  });

  it('recognises a 400/422 submit answer as a known refusal', () => {
    expect(isKycValidationRefusal({ response: { status: 400 } })).toBe(true);
    expect(isKycValidationRefusal({ response: { status: 422 } })).toBe(true);
    expect(isKycValidationRefusal({ response: { status: 500 } })).toBe(false);
    expect(isKycValidationRefusal(new Error('network'))).toBe(false);
  });
});
