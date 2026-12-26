import { activeCustomerAddressWrite, geocodedAddressText, confirmedCustomerAddressWrite, customerProfileAddressWrites, CUSTOMER_ADDRESS_WRITE_TTL_MS, normalizeAddressComparable, type CustomerAddressWrite } from './customer-address-write';
import { useAuthStore } from '../../store/auth.store';
import { canonicalCustomerAddressArea } from './customer-administrative-area';
import type { AddressData } from '../../api/users.api';

const attempt: CustomerAddressWrite = { ownerId: 'customer', payload: { line1: 'Street', lat: 10.123456789, lng: 106.987654321 }, baselineIds: ['old'], knownId: null, posting: false };
const row = { id: 'new', userId: 'customer', line1: 'Street', lat: 10.1234568, lng: 106.9876543 } as AddressData;

it('reconciles storage rounding but rejects other owners, old rows, and in-flight writes', () => {
  expect(confirmedCustomerAddressWrite(attempt, [row])).toBe(row);
  expect(confirmedCustomerAddressWrite(attempt, [{ ...row, userId: 'another' }])).toBeUndefined();
  expect(confirmedCustomerAddressWrite(attempt, [{ ...row, id: 'old' }])).toBeUndefined();
  expect(confirmedCustomerAddressWrite({ ...attempt, posting: true }, [row])).toBeUndefined();
});
it('requires both the acknowledged update id and exact saved fields', () => {
  const updated = { ...attempt, knownId: 'old' };
  expect(confirmedCustomerAddressWrite(updated, [row])).toBeUndefined();
  expect(confirmedCustomerAddressWrite(updated, [{ ...row, id: 'old', lng: 105 }])).toBeUndefined();
  expect(confirmedCustomerAddressWrite(updated, [{ ...row, id: 'old' }])?.id).toBe('old');
});
it('does not guess a ward from a historical district or incomplete reverse', () => {
  expect(canonicalCustomerAddressArea({ formattedAddress: 'Street' }).district).toBe('');
  expect(canonicalCustomerAddressArea({ formattedAddress: 'Street', provinceCode: '79', district: 'Quận 1', districtCode: '760' }).districtCode).toBeUndefined();
});
it('resolves an explicitly named canonical ward without using historical district codes', () => {
  expect(canonicalCustomerAddressArea({ formattedAddress: 'Street', provinceCode: '79', ward: 'Phường Bến Thành', district: 'Quận 1', districtCode: '760' })).toEqual({ province: 'Thành phố Hồ Chí Minh', provinceCode: '79', ward: 'Phường Bến Thành', district: 'Phường Bến Thành', districtCode: '26743' });
});
it('rejects conflicting province codes and known province names', () => {
  expect(canonicalCustomerAddressArea({ formattedAddress: 'Street', province: 'Thành phố Hà Nội', provinceCode: '79' }).province).toBe('');
});

describe('K1 address write reconciliation', () => {
  const first: CustomerAddressWrite = { ownerId: 'customer', payload: { label: 'Nhà  riêng', line1: '12  Lê Lợi', isDefault: false }, baselineIds: [], knownId: null, posting: false };
  const saved = { id: 'a1', userId: 'customer', label: 'Nhà riêng', line1: '12 Lê Lợi', isDefault: true } as AddressData;

  it('accepts the first address the server made default and stored with collapsed spaces', () => {
    expect(confirmedCustomerAddressWrite(first, [saved])).toBe(saved);
    expect(confirmedCustomerAddressWrite({ ...first, payload: { ...first.payload, isDefault: true } }, [{ ...saved, isDefault: false }])).toBeUndefined();
    expect(confirmedCustomerAddressWrite(first, [{ ...saved, line1: '13 Lê Lợi' }])).toBeUndefined();
  });

  it('trusts the id the server returned for an answered write', () => {
    expect(confirmedCustomerAddressWrite({ ...first, knownId: 'a1', acknowledged: true }, [{ ...saved, label: 'Khác' }])?.id).toBe('a1');
    expect(confirmedCustomerAddressWrite({ ...first, knownId: 'a1', acknowledged: true }, [{ ...saved, id: 'a2' }])).toBeUndefined();
  });

  it('normalises NFC and no-break spaces like the server', () => {
    expect(normalizeAddressComparable(' Nha\u0300\u00a0 rie\u0302ng ')).toBe('Nhà riêng');
  });

  it('drops locks of another account, another session or past the time limit', () => {
    customerProfileAddressWrites.set('other', { ...first, ownerId: 'other', generation: 1 });
    customerProfileAddressWrites.set('customer', { ...first, generation: 1, startedAt: 1000 });
    expect(activeCustomerAddressWrite('customer', 1, 2000)).toBeDefined();
    expect(customerProfileAddressWrites.has('other')).toBe(false);
    expect(activeCustomerAddressWrite('customer', 2, 2000)).toBeUndefined();
    customerProfileAddressWrites.set('customer', { ...first, generation: 1, startedAt: 0 });
    expect(activeCustomerAddressWrite('customer', 1, CUSTOMER_ADDRESS_WRITE_TTL_MS + 1)).toBeUndefined();
    customerProfileAddressWrites.set('customer', { ...first, generation: 1, startedAt: 0, posting: true });
    expect(activeCustomerAddressWrite('customer', 1, CUSTOMER_ADDRESS_WRITE_TTL_MS + 1)).toBeDefined();
  });

  it('clears every lock on logout', () => {
    customerProfileAddressWrites.set('customer', { ...first });
    useAuthStore.getState().setAuth('t', { id: 'customer', role: 'customer' } as never);
    useAuthStore.getState().logout();
    expect(customerProfileAddressWrites.size).toBe(0);
  });
});

describe('C13 map text is cleaned to what the server accepts', () => {
  it('drops plus codes, "+", emoji and other refused symbols, keeping Vietnamese text', () => {
    expect(geocodedAddressText('7P28+XG, Phường Bến Thành, Quận 1')).toBe('Phường Bến Thành, Quận 1');
    expect(geocodedAddressText('12 Lê Lợi + 14 Lê Lợi 🏠, P. Bến Nghé')).toBe('12 Lê Lợi 14 Lê Lợi, P. Bến Nghé');
    expect(geocodedAddressText('Hẻm 5/7 (cạnh chợ) #3 – Nguyễn Trãi')).toBe('Hẻm 5/7 (cạnh chợ) #3 – Nguyễn Trãi');
    expect(geocodedAddressText('Số 1; đường \u201cA\u201d, , ')).toBe('Số 1 đường A');
    expect(geocodedAddressText(null)).toBe('');
  });
});
