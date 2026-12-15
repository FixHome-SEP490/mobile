import { readCandidateCustomerLocation } from './bookings.api';

describe('readCandidateCustomerLocation', () => {
  it('reads the customer address Backend puts in meta', () => {
    expect(readCandidateCustomerLocation({ data: [], meta: { customerLocation: { lat: 10.79, lng: 106.69 } } })).toEqual({ lat: 10.79, lng: 106.69 });
  });
  it('is null when absent or not numbers', () => {
    expect(readCandidateCustomerLocation({ data: [] })).toBeNull();
    expect(readCandidateCustomerLocation({ meta: { customerLocation: { lat: '10', lng: 106 } } })).toBeNull();
    expect(readCandidateCustomerLocation({ meta: { customerLocation: { lat: Number.NaN, lng: 106 } } })).toBeNull();
    expect(readCandidateCustomerLocation(null)).toBeNull();
  });
});
