import { foldSearchText, matchesSearch } from './search-text';

describe('accent-insensitive search (bug 416)', () => {
  it('ignores accents, case and đ', () => {
    expect(foldSearchText('Nguyễn Văn Đức')).toBe('nguyen van duc');
    expect(matchesSearch('nguyen', 'Nguyễn Văn A')).toBe(true);
    expect(matchesSearch('ĐỨC', 'Trần Minh Đức')).toBe(true);
    expect(matchesSearch('duc', 'Trần Minh Đức')).toBe(true);
  });

  it('treats the old and new tone placements as the same name', () => {
    expect(matchesSearch('Hoà', 'Lê Thị Hòa')).toBe(true);
    expect(matchesSearch('Hòa', 'Lê Thị Hoà')).toBe(true);
    expect(matchesSearch('thuý', 'Phạm Thúy')).toBe(true);
    expect(matchesSearch('Quỳnh', 'Quỳnh')).toBe(true);
    expect(matchesSearch('Huỳ', 'Hùy')).toBe(true);
  });

  it('works on decomposed input and extra spaces, and an empty query matches everything', () => {
    expect(matchesSearch('le  thi'.normalize('NFD'), 'Lê Thị Hoà')).toBe(true);
    expect(matchesSearch('  ', 'Ai cũng được')).toBe(true);
    expect(matchesSearch('xyz', 'Lê Thị Hoà', null, undefined)).toBe(false);
  });
});
