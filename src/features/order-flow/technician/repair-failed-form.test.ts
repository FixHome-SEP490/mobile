import { repairFailedBody, repairFailedProblem } from './repair-failed-form';

describe('repairFailedProblem', () => {
  it('allows at most 3 photos', () => {
    expect(repairFailedProblem({ photoCount: 0 })).toBeNull();
    expect(repairFailedProblem({ photoCount: 4 })).toContain('3');
  });
});

describe('repairFailedBody', () => {
  it('cuts the note at 500 and sorts photos so a retry compares equal', () => {
    const body = repairFailedBody({ reason: 'beyond_repair', note: ` ${'x'.repeat(600)} `, photoEvidenceIds: ['b', 'a'] });
    expect(body.note).toHaveLength(500);
    expect(body.photoEvidenceIds).toEqual(['a', 'b']);
  });
  it('leaves out an empty note and photos', () => {
    expect(repairFailedBody({ reason: 'other', note: '  ', photoEvidenceIds: [] })).toEqual({ reason: 'other' });
  });
});
