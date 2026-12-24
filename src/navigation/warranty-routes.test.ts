// The app has no Node typings; this test only reads the navigator's source text.
declare const require: (module: string) => any;
declare const __dirname: string;
const fs = require('fs');
const path = require('path');

const source: string = fs.readFileSync(path.join(__dirname, 'AppNavigator.tsx'), 'utf8');
const registered = (name: string) => (source.match(new RegExp(`<Stack\.Screen name="${name}"`, 'g')) ?? []).length;

describe('warranty routes in AppNavigator', () => {
  // The root stack has one block per role: a route missing from a block does nothing when that role taps it (no error).
  it.each(['CustomerWarrantyClaimDetail', 'CustomerWarrantyDetail', 'WarrantyPartRecords'])('%s is registered for both customers and technicians', (name) => {
    expect(registered(name)).toBeGreaterThanOrEqual(2);
  });

  it.each(['TechnicianWarrantyTask', 'TechnicianWarrantyStep', 'TechnicianWarrantyDetail'])('%s is registered for technicians', (name) => {
    expect(registered(name)).toBeGreaterThanOrEqual(1);
  });

  it('no longer registers the retired customer warranty screens', () => {
    for (const name of ['CustomerWarrantyResult', 'CustomerWarrantyRespond', 'CustomerWarrantyRequest', 'CustomerWarrantyClaim']) expect(registered(name)).toBe(0);
  });
});
