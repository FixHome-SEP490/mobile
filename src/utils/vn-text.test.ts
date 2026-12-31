import { formatAddressText, stripPlusCode, vnIncludes, vnSameTextKey, vnSearchKey } from './vn-text';

describe('formatAddressText (bugs 381, 445)', () => {
  it('drops the repeated ward, the other accent spelling and "Việt Nam" in the middle', () => {
    expect(formatAddressText([
      'Hầm gửi xe Nhà Văn hóa Sinh viên, Phường Đông Hòa, Việt Nam',
      'Phường Đông Hòa',
      'Phường Đông Hoà',
      'Thành phố Hồ Chí Minh',
    ])).toBe('Hầm gửi xe Nhà Văn hóa Sinh viên, Phường Đông Hòa, Thành phố Hồ Chí Minh');
  });

  it('keeps every distinct part and skips empty ones', () => {
    expect(formatAddressText(['12 Lê Lợi', 'Phường Bến Thành', null, '', 'Thành phố Hồ Chí Minh']))
      .toBe('12 Lê Lợi, Phường Bến Thành, Thành phố Hồ Chí Minh');
  });

  it('does not merge names that differ only by tone (Hòa vs Hóa)', () => {
    expect(formatAddressText(['1 Đường A', 'Phường Tân Hòa', 'Phường Tân Hóa'])).toBe('1 Đường A, Phường Tân Hòa, Phường Tân Hóa');
  });

  it('a shorter form of a part already shown is not repeated', () => {
    expect(formatAddressText(['5 Lý Thường Kiệt, Phường Đông Hòa', 'Đông Hoà'])).toBe('5 Lý Thường Kiệt, Phường Đông Hòa');
  });

  it('compares case-insensitively and with any Unicode form', () => {
    expect(formatAddressText(['a, PHƯỜNG ĐÔNG HÒA', 'Phường Đông Hòa'.normalize('NFD')])).toBe('a, PHƯỜNG ĐÔNG HÒA');
  });
});

describe('vnSameTextKey', () => {
  it('treats old and new accent placement as the same word', () => {
    expect(vnSameTextKey('Hoà')).toBe(vnSameTextKey('Hòa'));
    expect(vnSameTextKey('Thuỷ')).toBe(vnSameTextKey('Thủy'));
    expect(vnSameTextKey('Khoá')).toBe(vnSameTextKey('Khóa'));
    expect(vnSameTextKey('Hòa')).not.toBe(vnSameTextKey('Hóa'));
  });
});

describe('vnIncludes / vnSearchKey (bug 436)', () => {
  it('finds a place whatever accents or case are typed', () => {
    expect(vnIncludes('Phường Đông Hoà', 'Đông Hòa')).toBe(true);
    expect(vnIncludes('Phường Đông Hoà', 'dong hoa')).toBe(true);
    expect(vnIncludes('Phường Bến Thành', 'Ben Thanh')).toBe(true);
    expect(vnIncludes('Thành phố Hồ Chí Minh', 'ho chi')).toBe(true);
    expect(vnIncludes('Tỉnh Đắk Lắk', 'dak lak')).toBe(true);
    expect(vnIncludes('Phường Bến Thành', 'Ben Nghe')).toBe(false);
    expect(vnIncludes('Phường Bến Thành', '  ')).toBe(true);
    expect(vnSearchKey('  ĐÔNG   Hoà ')).toBe('dong hoa');
  });
});

describe('stripPlusCode (bug 418)', () => {
  it('drops a map plus code and tidies the commas', () => {
    expect(stripPlusCode('7P28+XG, Phường Bến Thành, Thành phố Hồ Chí Minh')).toBe('Phường Bến Thành, Thành phố Hồ Chí Minh');
    expect(stripPlusCode('M8PX+2Q8 Hầm gửi xe, Phường Đông Hòa')).toBe('Hầm gửi xe, Phường Đông Hòa');
    expect(stripPlusCode('12 Lê Lợi, Quận 1')).toBe('12 Lê Lợi, Quận 1');
    expect(stripPlusCode('Số 5+6 Ngõ A')).toBe('Số 5+6 Ngõ A');
  });
});

describe('formatAddressText on a stored one-line snapshot (mobile sweep 30/12)', () => {
  it('drops the ward a snapshot repeats after its postal code, and keeps the street', () => {
    expect(formatAddressText(['12 Đường Tân Trào, 72916 Phường Tân Mỹ, Phường Tân Mỹ, Thành phố Hồ Chí Minh']))
      .toBe('12 Đường Tân Trào, 72916 Phường Tân Mỹ, Thành phố Hồ Chí Minh');
    expect(formatAddressText(['Đường KTX, 75308 Phường Đông Hòa, Phường Đông Hoà, Thành phố Hồ Chí Minh']))
      .toBe('Đường KTX, 75308 Phường Đông Hòa, Thành phố Hồ Chí Minh');
  });
});
