import { maskViDate } from './SkillEvidenceFormFields';

describe('maskViDate', () => {
  it('puts the slashes in while typing and drops anything that is not a digit', () => {
    expect(maskViDate('1')).toBe('1');
    expect(maskViDate('12')).toBe('12');
    expect(maskViDate('120')).toBe('12/0');
    expect(maskViDate('1205')).toBe('12/05');
    expect(maskViDate('12052026')).toBe('12/05/2026');
    expect(maskViDate('12/05/2026')).toBe('12/05/2026');
    expect(maskViDate('12/05/20269')).toBe('12/05/2026');
    expect(maskViDate('ab')).toBe('');
  });
  it('lets the last slash be deleted', () => {
    expect(maskViDate('12/')).toBe('12');
  });
});
