// Unit test: kiểm thử từng hàm của server.js (không cần bật server, không gọi HTTP)
// Chạy: npm run test:unit
const { test, describe, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const app = require('../server.js');
const { cleanText, normalizeRegistration, isValidRegistration, safeUser, isAdmin,
        listingInput, saveListingImages, userFor, readBody, sessions, uploadPath } = app;

// ---- Dọn các ảnh do test tạo ra trong public/uploads ----
const before = new Set(fs.readdirSync(uploadPath));
after(() => {
  for (const f of fs.readdirSync(uploadPath)) if (!before.has(f)) fs.rmSync(path.join(uploadPath, f), { force: true });
});

// ---- Dữ liệu mẫu ----
const goodListing = () => ({
  title: 'Nhà phố An Phú', type: 'Nhà riêng', location: 'Thủ Đức, TP.HCM',
  price: 5.8, area: 112, description: 'Nhà đẹp, pháp lý rõ ràng', phone: '0912345678',
});
const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const bigImage = (bytes) => 'data:image/jpeg;base64,' + Buffer.alloc(bytes, 1).toString('base64');

// =============== cleanText ===============
describe('cleanText', () => {
  test('UT_CT_01 cắt khoảng trắng hai đầu', () => assert.equal(cleanText('  abc  '), 'abc'));
  test('UT_CT_02 giới hạn độ dài theo tham số max', () => assert.equal(cleanText('abcdef', 3), 'abc'));
  test('UT_CT_03 độ dài mặc định là 180', () => assert.equal(cleanText('x'.repeat(300)).length, 180));
  test('UT_CT_04 null, undefined, 0 -> chuỗi rỗng', () => {
    assert.equal(cleanText(null), ''); assert.equal(cleanText(undefined), ''); assert.equal(cleanText(0), '');
  });
  test('UT_CT_05 số được đổi sang chuỗi', () => assert.equal(cleanText(12345), '12345'));
  test('UT_CT_06 chỉ toàn dấu cách -> chuỗi rỗng', () => assert.equal(cleanText('     '), ''));
});

// =============== normalizeRegistration ===============
describe('normalizeRegistration', () => {
  test('UT_NR_01 email được hạ chữ thường và cắt khoảng trắng', () =>
    assert.equal(normalizeRegistration({ email: '  ABC@Test.COM ' }).email, 'abc@test.com'));
  test('UT_NR_02 tên bị cắt tối đa 80 ký tự', () =>
    assert.equal(normalizeRegistration({ name: 'a'.repeat(100) }).name.length, 80));
  test('UT_NR_03 SĐT bị cắt tối đa 24 ký tự', () =>
    assert.equal(normalizeRegistration({ phone: '1'.repeat(40) }).phone.length, 24));
  test('UT_NR_04 mật khẩu KHÔNG bị cắt khoảng trắng', () =>
    assert.equal(normalizeRegistration({ password: ' ab ' }).password, ' ab '));
  test('UT_NR_05 mật khẩu dạng số được đổi sang chuỗi', () =>
    assert.equal(normalizeRegistration({ password: 12345678 }).password, '12345678'));
  test('UT_NR_06 thiếu trường -> chuỗi rỗng', () =>
    assert.deepEqual(normalizeRegistration({}), { name: '', email: '', phone: '', password: '' }));
});

// =============== isValidRegistration (phủ điều kiện C1-C4) ===============
describe('isValidRegistration', () => {
  const ok = { name: 'An', email: 'a@b.co', phone: '12345678', password: '12345678' };
  const check = (patch) => isValidRegistration({ ...ok, ...patch });

  test('UT_IV_01 dữ liệu hợp lệ (đúng các giá trị biên)', () => assert.equal(check({}), true));
  test('UT_IV_02 C1: tên 1 ký tự -> sai', () => assert.equal(check({ name: 'A' }), false));
  test('UT_IV_03 C1: tên rỗng -> sai', () => assert.equal(check({ name: '' }), false));
  test('UT_IV_04 C2: email thiếu @ -> sai', () => assert.equal(check({ email: 'abc.com' }), false));
  test('UT_IV_05 C2: email thiếu dấu chấm sau @ -> sai', () => assert.equal(check({ email: 'a@b' }), false));
  test('UT_IV_06 C2: email có khoảng trắng giữa -> sai', () => assert.equal(check({ email: 'a b@c.com' }), false));
  test('UT_IV_07 C2: email rỗng -> sai', () => assert.equal(check({ email: '' }), false));
  test('UT_IV_08 C3: mật khẩu 7 ký tự -> sai', () => assert.equal(check({ password: '1234567' }), false));
  test('UT_IV_09 C3: mật khẩu 8 ký tự -> đúng', () => assert.equal(check({ password: '12345678' }), true));
  test('UT_IV_10 C4: SĐT 7 ký tự -> sai', () => assert.equal(check({ phone: '1234567' }), false));
  test('UT_IV_11 C4: SĐT 8 ký tự -> đúng', () => assert.equal(check({ phone: '12345678' }), true));
  test('UT_IV_12 C4: SĐT 24 ký tự -> đúng', () => assert.equal(check({ phone: '1'.repeat(24) }), true));
  test('UT_IV_13 C4: SĐT 25 ký tự -> sai', () => assert.equal(check({ phone: '1'.repeat(25) }), false));
  test('UT_IV_14 C4: SĐT có chữ cái -> sai', () => assert.equal(check({ phone: '09123abc78' }), false));
  test('UT_IV_15 C4: SĐT dạng quốc tế +84 (912) 345-678 -> đúng', () =>
    assert.equal(check({ phone: '+84 (912) 345-678' }), true));

  // Lỗi đã biết: các test dưới đây MONG ĐỢI hệ thống từ chối, nhưng code hiện tại chấp nhận.
  // Đánh dấu todo để bộ test vẫn chạy xong và báo cáo đây là lỗi cần sửa.
  test('UT_IV_16 [LỖI LIM-01] mật khẩu 8 dấu cách phải bị từ chối', { todo: 'Code chưa cắt khoảng trắng mật khẩu' }, () =>
    assert.equal(check({ password: '        ' }), false));
  test('UT_IV_17 [LỖI LIM-02] SĐT toàn dấu gạch ---------- phải bị từ chối', { todo: 'Regex SĐT quá lỏng' }, () =>
    assert.equal(check({ phone: '--------' }), false));
});

// =============== safeUser / isAdmin ===============
describe('safeUser và isAdmin', () => {
  const user = { id: 'u1', name: 'An', email: 'admin@test.com', phone: '0912345678', salt: 'S', hash: 'H' };
  const saved = process.env.ADMIN_EMAIL;
  after(() => { if (saved === undefined) delete process.env.ADMIN_EMAIL; else process.env.ADMIN_EMAIL = saved; });

  test('UT_SU_01 user null -> null', () => assert.equal(safeUser(null), null));
  test('UT_SU_02 không lộ salt, hash, password', () => {
    const out = safeUser(user);
    assert.deepEqual(Object.keys(out).sort(), ['email', 'id', 'name', 'phone', 'role']);
  });
  test('UT_SU_03 không đặt ADMIN_EMAIL -> role user', () => {
    delete process.env.ADMIN_EMAIL;
    assert.equal(safeUser(user).role, 'user');
  });
  test('UT_SU_04 email trùng ADMIN_EMAIL -> role admin', () => {
    process.env.ADMIN_EMAIL = 'admin@test.com';
    assert.equal(safeUser(user).role, 'admin');
  });
  test('UT_SU_05 ADMIN_EMAIL viết hoa vẫn khớp (so sánh chữ thường)', () => {
    process.env.ADMIN_EMAIL = 'ADMIN@TEST.COM';
    assert.equal(safeUser(user).role, 'admin');
  });
  test('UT_SU_06 isAdmin: null -> false', () => assert.equal(isAdmin(null), false));
  test('UT_SU_07 isAdmin: đúng email admin -> true', () => {
    process.env.ADMIN_EMAIL = 'admin@test.com';
    assert.equal(isAdmin(user), true);
  });
  test('UT_SU_08 isAdmin: email khác -> false', () => {
    process.env.ADMIN_EMAIL = 'admin@test.com';
    assert.equal(isAdmin({ ...user, email: 'khac@test.com' }), false);
  });
});

// =============== listingInput ===============
describe('listingInput', () => {
  test('UT_LI_01 dữ liệu hợp lệ -> trả về tin đã chuẩn hóa', () => {
    const item = listingInput(goodListing());
    assert.equal(item.title, 'Nhà phố An Phú');
    assert.equal(item.price, 5.8);
    assert.equal(item.mode, 'Mua bán');
    assert.deepEqual(item.images, []);
  });
  test('UT_LI_02 mode "Cho thuê" được giữ nguyên', () =>
    assert.equal(listingInput({ ...goodListing(), mode: 'Cho thuê' }).mode, 'Cho thuê'));
  test('UT_LI_03 mode lạ -> mặc định "Mua bán"', () =>
    assert.equal(listingInput({ ...goodListing(), mode: 'abc' }).mode, 'Mua bán'));
  test('UT_LI_04 beds, baths không phải số -> 0', () => {
    const item = listingInput({ ...goodListing(), beds: 'abc', baths: undefined });
    assert.equal(item.beds, 0); assert.equal(item.baths, 0);
  });
  test('UT_LI_05 tiêu đề dài bị cắt còn 100 ký tự', () =>
    assert.equal(listingInput({ ...goodListing(), title: 'a'.repeat(150) }).title.length, 100));
  test('UT_LI_06 giá dạng chuỗi số được đổi sang số', () =>
    assert.equal(listingInput({ ...goodListing(), price: '7.5' }).price, 7.5));
  test('UT_LI_07 amenities: tối đa 20 mục, mỗi mục tối đa 40 ký tự', () => {
    const list = Array.from({ length: 30 }, () => 'x'.repeat(60));
    const out = listingInput({ ...goodListing(), amenities: list }).amenities;
    assert.equal(out.length, 20); assert.equal(out[0].length, 40);
  });
  test('UT_LI_08 amenities không phải mảng -> []', () =>
    assert.deepEqual(listingInput({ ...goodListing(), amenities: 'abc' }).amenities, []));
  test('UT_LI_09 latitude, longitude không hợp lệ -> null', () => {
    const item = listingInput({ ...goodListing(), latitude: 'x', longitude: undefined });
    assert.equal(item.latitude, null); assert.equal(item.longitude, null);
  });

  const invalid = [
    ['UT_LI_10 thiếu title', { title: '' }],
    ['UT_LI_11 thiếu type', { type: '' }],
    ['UT_LI_12 thiếu location', { location: '' }],
    ['UT_LI_13 giá bằng 0', { price: 0 }],
    ['UT_LI_14 giá âm', { price: -1 }],
    ['UT_LI_15 giá không phải số', { price: 'abc' }],
    ['UT_LI_16 diện tích bằng 0', { area: 0 }],
    ['UT_LI_17 diện tích không phải số', { area: 'abc' }],
    ['UT_LI_18 thiếu mô tả', { description: '' }],
    ['UT_LI_19 SĐT sai định dạng', { phone: 'abc' }],
    ['UT_LI_20 SĐT quá ngắn', { phone: '1234567' }],
  ];
  for (const [name, patch] of invalid) {
    test(`${name} -> ném lỗi`, () =>
      assert.throws(() => listingInput({ ...goodListing(), ...patch }), /Vui lòng nhập đầy đủ thông tin hợp lệ/));
  }
});

// =============== saveListingImages ===============
describe('saveListingImages', () => {
  test('UT_SI_01 không phải mảng -> []', () => assert.deepEqual(saveListingImages(undefined), []));
  test('UT_SI_02 mảng rỗng -> []', () => assert.deepEqual(saveListingImages([]), []));
  test('UT_SI_03 6 ảnh -> lỗi tối đa 5 ảnh', () =>
    assert.throws(() => saveListingImages(Array(6).fill(PNG_1PX)), /tối đa 5 ảnh/));
  test('UT_SI_04 định dạng gif không được hỗ trợ -> lỗi', () =>
    assert.throws(() => saveListingImages(['data:image/gif;base64,R0lGOD']), /định dạng không hợp lệ/));
  test('UT_SI_05 chuỗi không phải data URL -> lỗi', () =>
    assert.throws(() => saveListingImages(['http://abc.com/a.png']), /định dạng không hợp lệ/));
  test('UT_SI_06 ảnh png hợp lệ -> lưu file và trả về đường dẫn /uploads/', () => {
    const [url] = saveListingImages([PNG_1PX]);
    assert.match(url, /^\/uploads\/[0-9a-f-]+\.png$/);
    assert.ok(fs.existsSync(path.join(uploadPath, path.basename(url))));
  });
  test('UT_SI_07 ảnh jpeg được lưu với đuôi .jpg', () => {
    const [url] = saveListingImages([bigImage(100)]);
    assert.match(url, /\.jpg$/);
  });
  test('UT_SI_08 ảnh lớn hơn 1,2 MB -> lỗi', () =>
    assert.throws(() => saveListingImages([bigImage(1300000)]), /nhỏ hơn 1,2 MB/));
  test('UT_SI_09 tổng dung lượng vượt 5,5 MB -> lỗi', () =>
    assert.throws(() => saveListingImages(Array(5).fill(bigImage(1190000))), /Tổng dung lượng ảnh vượt giới hạn/));
});

// =============== userFor (đọc cookie phiên) ===============
describe('userFor', () => {
  const u = { id: 'u9', email: 'x@y.z' };
  const req = (cookie) => ({ headers: cookie === undefined ? {} : { cookie } });
  sessions.set('TOKEN123', u);

  test('UT_UF_01 không có cookie -> null', () => assert.equal(userFor(req()), null));
  test('UT_UF_02 cookie đúng token -> trả về user', () =>
    assert.equal(userFor(req('an_cu_session=TOKEN123')), u));
  test('UT_UF_03 token không tồn tại -> null', () =>
    assert.equal(userFor(req('an_cu_session=KHONGCO')), null));
  test('UT_UF_04 nhiều cookie, tìm đúng cookie phiên', () =>
    assert.equal(userFor(req('theme=dark; an_cu_session=TOKEN123; lang=vi')), u));
  test('UT_UF_05 cookie tên khác -> null', () => assert.equal(userFor(req('session=TOKEN123')), null));
  after(() => sessions.delete('TOKEN123'));
});

// =============== readBody ===============
describe('readBody', () => {
  const fakeReq = () => { const r = new EventEmitter(); r.destroy = () => {}; return r; };

  test('UT_RB_01 body rỗng -> {}', async () => {
    const r = fakeReq(); const p = readBody(r); r.emit('end');
    assert.deepEqual(await p, {});
  });
  test('UT_RB_02 JSON hợp lệ -> object', async () => {
    const r = fakeReq(); const p = readBody(r);
    r.emit('data', '{"a":1,'); r.emit('data', '"b":"x"}'); r.emit('end');
    assert.deepEqual(await p, { a: 1, b: 'x' });
  });
  test('UT_RB_03 JSON sai cú pháp -> lỗi "Dữ liệu không hợp lệ"', async () => {
    const r = fakeReq(); const p = readBody(r);
    r.emit('data', '{"a": '); r.emit('end');
    await assert.rejects(p, /Dữ liệu không hợp lệ/);
  });
  test('UT_RB_04 body lớn hơn 8 triệu ký tự -> lỗi', async () => {
    const r = fakeReq(); const p = readBody(r);
    r.emit('data', 'x'.repeat(8e6 + 1));
    await assert.rejects(p, /quá lớn/);
  });
});