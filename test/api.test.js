// Kiểm thử hộp trắng cho các API còn lại của server.js (thiết kế theo từng nhánh if/else trong code)
// Mỗi lần chạy dùng một bản sao tạm của dự án nên dữ liệu luôn sạch, không đụng data.json thật.
// Chạy: npm run test:api2
const { test, describe, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const ADMIN_EMAIL = 'admin_test@example.com';
const stamp = Date.now();

// ---------- Hạ tầng test ----------
async function startServer(port, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ancu-'));
  fs.copyFileSync(path.join(ROOT, 'server.js'), path.join(dir, 'server.js'));
  fs.cpSync(path.join(ROOT, 'public'), path.join(dir, 'public'), {
    recursive: true, filter: (s) => !s.includes(`${path.sep}uploads`),
  });
  const child = spawn(process.execPath, ['server.js'], {
    cwd: dir, stdio: 'ignore',
    env: { ...process.env, PORT: String(port), ADMIN_EMAIL: '', GOOGLE_MAPS_BROWSER_KEY: '', ...env },
  });
  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 60; i++) {
    try { await fetch(base + '/api/maps-config'); return { dir, child, base }; }
    catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error('Server không khởi động được');
}
const stop = (s) => { if (s) { s.child.kill(); fs.rmSync(s.dir, { recursive: true, force: true }); } };

function api(base) {
  return async (method, url, body, cookie) => {
    const headers = { 'Content-Type': 'application/json' };
    if (cookie) headers.Cookie = cookie;
    const res = await fetch(base + url, {
      method, headers,
      body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let json = null; try { json = JSON.parse(text); } catch {}
    const setCookie = res.headers.get('set-cookie') || '';
    return { status: res.status, json, text, setCookie, type: res.headers.get('content-type') || '', cookie: setCookie.split(';')[0] };
  };
}

const PNG_1PX = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';
const goodListing = (o = {}) => ({
  title: 'Nhà test hộp trắng', type: 'Nhà riêng', location: 'Quận 1, TP.HCM',
  price: 4.2, area: 90, beds: 2, baths: 2, description: 'Mô tả test', phone: '0912345678', ...o,
});
const inHours = (h) => new Date(Date.now() + h * 3600000).toISOString();

// =====================================================================
// NHÓM A: server CÓ ADMIN_EMAIL (tin mới phải chờ duyệt)
// =====================================================================
describe('Server có kiểm duyệt (ADMIN_EMAIL)', () => {
  let S, call;
  const U = {}; // admin, alice, bob  -> { cookie, id }
  const ids = {}; // id các tin / lịch hẹn / giao dịch dùng chung giữa các test

  async function signup(name, email) {
    const r = await call('POST', '/api/register', { name, email, phone: '0912345678', password: 'Matkhau123' });
    assert.equal(r.status, 201, `đăng ký ${email} thất bại`);
    return { cookie: r.cookie, id: r.json.user.id, role: r.json.user.role };
  }

  before(async () => {
    S = await startServer(3101, { ADMIN_EMAIL, GOOGLE_MAPS_BROWSER_KEY: 'KEY123' });
    call = api(S.base);
    U.admin = await signup('Quan Tri', ADMIN_EMAIL);
    U.alice = await signup('Alice', `alice_${stamp}@test.com`);
    U.bob = await signup('Bob', `bob_${stamp}@test.com`);
  });
  after(() => stop(S));

  // ---------- Hạ tầng / bảo mật dữ liệu ----------
  describe('Hạ tầng và lưu trữ', () => {
    test('MISC_01 maps-config trả về browserKey cấu hình', async () => {
      const r = await call('GET', '/api/maps-config');
      assert.equal(r.status, 200); assert.equal(r.json.browserKey, 'KEY123');
    });
    test('MISC_02 API không tồn tại -> 404', async () => {
      const r = await call('GET', '/api/khong-co');
      assert.equal(r.status, 404); assert.equal(r.json.error, 'Không tìm thấy API.');
    });
    test('MISC_03 tài khoản ADMIN_EMAIL có role admin, người khác là user', () => {
      assert.equal(U.admin.role, 'admin'); assert.equal(U.alice.role, 'user');
    });
    test('MISC_04 data.json không lưu mật khẩu gốc, chỉ lưu salt + hash scrypt', () => {
      const db = JSON.parse(fs.readFileSync(path.join(S.dir, 'data.json'), 'utf8'));
      const alice = db.users.find((u) => u.email === `alice_${stamp}@test.com`);
      assert.ok(alice); assert.ok(!('password' in alice));
      assert.match(alice.salt, /^[0-9a-f]{32}$/); assert.match(alice.hash, /^[0-9a-f]{128}$/);
      assert.notEqual(alice.hash, 'Matkhau123');
      assert.deepEqual(db.favorites[alice.id], []);
    });
    test('MISC_05 hai tài khoản cùng mật khẩu có hash khác nhau (muối ngẫu nhiên)', () => {
      const db = JSON.parse(fs.readFileSync(path.join(S.dir, 'data.json'), 'utf8'));
      const a = db.users.find((u) => u.id === U.alice.id), b = db.users.find((u) => u.id === U.bob.id);
      assert.notEqual(a.hash, b.hash); assert.notEqual(a.salt, b.salt);
    });
    test('MISC_06 đăng xuất: xóa cookie (Max-Age=0) và vô hiệu phiên', async () => {
      const login = await call('POST', '/api/login', { email: `bob_${stamp}@test.com`, password: 'Matkhau123' });
      const out = await call('POST', '/api/logout', {}, login.cookie);
      assert.equal(out.status, 200); assert.match(out.setCookie, /Max-Age=0/);
      assert.equal((await call('GET', '/api/me', undefined, login.cookie)).json.user, null);
    });
    test('MISC_07 đăng xuất khi chưa có cookie vẫn trả 200', async () => {
      const r = await call('POST', '/api/logout', {});
      assert.equal(r.status, 200); assert.equal(r.json.ok, true);
    });
    test('MISC_08 /api/me trả danh sách favorites rỗng cho user mới', async () => {
      const r = await call('GET', '/api/me', undefined, U.bob.cookie);
      assert.deepEqual(r.json.favorites, []);
    });
  });

  // ---------- Yêu cầu đăng nhập: mỗi API bảo vệ phải trả 401 ----------
  describe('Chưa đăng nhập -> 401', () => {
    const cases = [
      ['AUTH_01', 'GET', '/api/favorites'], ['AUTH_02', 'POST', '/api/favorites', { id: 1 }],
      ['AUTH_03', 'GET', '/api/my-listings'], ['AUTH_04', 'GET', '/api/appointments'],
      ['AUTH_05', 'POST', '/api/appointments', {}], ['AUTH_06', 'PATCH', '/api/appointments/x', {}],
      ['AUTH_07', 'POST', '/api/reports', {}], ['AUTH_08', 'GET', '/api/payments'],
      ['AUTH_09', 'POST', '/api/payments', {}], ['AUTH_10', 'POST', '/api/payments/x/simulate', {}],
      ['AUTH_11', 'POST', '/api/listings', {}], ['AUTH_12', 'PATCH', '/api/listings/1', {}],
      ['AUTH_13', 'DELETE', '/api/listings/1'],
    ];
    for (const [id, method, url, body] of cases) {
      test(`${id} ${method} ${url} -> 401`, async () => {
        const r = await call(method, url, body);
        assert.equal(r.status, 401); assert.ok(r.json.error);
      });
    }
    const adminCases = [
      ['AUTH_14', 'GET', '/api/admin'], ['AUTH_15', 'PATCH', '/api/admin/listings/1', { status: 'Từ chối' }],
      ['AUTH_16', 'PATCH', '/api/admin/reports/x', {}],
    ];
    for (const [id, method, url, body] of adminCases) {
      test(`${id} ${method} ${url} khi chưa đăng nhập -> 403`, async () => {
        assert.equal((await call(method, url, body)).status, 403);
      });
    }
    test('AUTH_17 cookie phiên giả -> coi như chưa đăng nhập', async () => {
      const r = await call('GET', '/api/my-listings', undefined, 'an_cu_session=gia-mao');
      assert.equal(r.status, 401);
    });
  });

  // ---------- Tìm kiếm, lọc, sắp xếp, phân trang (8 tin mẫu) ----------
  describe('GET /api/listings', () => {
    const q = async (qs) => (await call('GET', '/api/listings' + qs)).json;
    const idsOf = (j) => j.listings.map((x) => x.id);

    test('LST_01 không tham số -> 8 tin, limit 8, offset 0', async () => {
      const j = await q('');
      assert.equal(j.total, 8); assert.equal(j.listings.length, 8);
      assert.equal(j.limit, 8); assert.equal(j.offset, 0);
    });
    test('LST_02 mặc định sắp mới nhất trước (id 1 đầu tiên)', async () => assert.equal((await q('')).listings[0].id, 1));
    test('LST_03 sort=price -> giá thấp nhất trước', async () => {
      const j = await q('?sort=price'); const prices = j.listings.map((x) => x.price);
      assert.deepEqual(prices, [...prices].sort((a, b) => a - b)); assert.equal(prices[0], 2.7);
    });
    test('LST_04 type=Căn hộ -> 2 tin', async () => assert.deepEqual(idsOf(await q('?type=' + encodeURIComponent('Căn hộ'))).sort(), [2, 5]));
    test('LST_05 type=Biệt thự -> 2 tin', async () => assert.equal((await q('?type=' + encodeURIComponent('Biệt thự'))).total, 2));
    test('LST_06 scope=house -> Nhà riêng + Biệt thự = 6 tin', async () => assert.equal((await q('?scope=house')).total, 6));
    test('LST_07 scope khác -> không lọc (8 tin)', async () => assert.equal((await q('?scope=abc')).total, 8));
    test('LST_08 mode=Cho thuê -> 0 tin', async () => assert.equal((await q('?mode=' + encodeURIComponent('Cho thuê'))).total, 0));
    test('LST_09 mode=Mua bán -> 8 tin', async () => assert.equal((await q('?mode=' + encodeURIComponent('Mua bán'))).total, 8));
    test('LST_10 price=under-3 (dưới 3 tỷ) -> 1 tin', async () => assert.deepEqual(idsOf(await q('?price=under-3')), [5]));
    test('LST_11 price=3-6 (3 đến 6 tỷ) -> 3 tin', async () => assert.deepEqual(idsOf(await q('?price=3-6')).sort(), [1, 2, 6]));
    test('LST_12 price khác (trên 6 tỷ) -> 4 tin', async () => assert.deepEqual(idsOf(await q('?price=over-6')).sort(), [3, 4, 7, 8]));
    test('LST_13 minPrice=6&maxPrice=9 -> 3 tin', async () => assert.deepEqual(idsOf(await q('?minPrice=6&maxPrice=9')).sort(), [4, 7, 8]));
    test('LST_14 beds=4 -> 4 tin', async () => assert.equal((await q('?beds=4')).total, 4));
    test('LST_15 beds=3 (từ 3 phòng trở lên) -> 6 tin', async () => assert.equal((await q('?beds=3')).total, 6));
    test('LST_16 minArea=200 -> 2 tin', async () => assert.equal((await q('?minArea=200')).total, 2));
    test('LST_17 q=thảo điền -> 2 tin', async () => assert.deepEqual(idsOf(await q('?q=' + encodeURIComponent('thảo điền'))).sort(), [2, 4]));
    test('LST_18 q không phân biệt hoa thường (THẢO ĐIỀN)', async () => assert.equal((await q('?q=' + encodeURIComponent('THẢO ĐIỀN'))).total, 2));
    test('LST_19 q tìm theo cả tiêu đề và loại hình (biệt thự) -> 2 tin', async () => assert.deepEqual(idsOf(await q('?q=' + encodeURIComponent('biệt thự'))).sort(), [3, 7]));
    test('LST_20 q không khớp -> 0 tin', async () => assert.equal((await q('?q=zzzz')).total, 0));
    test('LST_21 kết hợp type + beds + price', async () => {
      const j = await q('?type=' + encodeURIComponent('Nhà riêng') + '&beds=4&price=over-6');
      assert.deepEqual(idsOf(j).sort(), [4, 8]);
    });
    test('LST_22 limit=3 -> 3 tin nhưng total vẫn 8', async () => {
      const j = await q('?limit=3'); assert.equal(j.listings.length, 3); assert.equal(j.total, 8);
    });
    test('LST_23 limit=100 bị chặn ở 24', async () => assert.equal((await q('?limit=100')).limit, 24));
    test('LST_24 limit=0 -> dùng mặc định 8', async () => assert.equal((await q('?limit=0')).limit, 8));
    test('LST_25 limit âm -> tối thiểu 1', async () => assert.equal((await q('?limit=-5')).limit, 1));
    test('LST_26 offset=6 -> còn 2 tin', async () => assert.equal((await q('?offset=6')).listings.length, 2));
    test('LST_27 offset âm -> về 0', async () => assert.equal((await q('?offset=-3')).offset, 0));
    test('LST_28 tin căn hộ được bổ sung project, floor, direction mặc định', async () => {
      const apt = (await q('?type=' + encodeURIComponent('Căn hộ'))).listings[0];
      assert.ok(apt.project); assert.match(apt.floor, /^\d+$/); assert.ok(apt.direction); assert.equal(apt.legal, 'Sổ hồng riêng');
    });
    test('LST_29 tin nhà riêng: project rỗng, floor "—"', async () => {
      const house = (await q('?type=' + encodeURIComponent('Nhà riêng'))).listings[0];
      assert.equal(house.project, ''); assert.equal(house.floor, '—');
    });
    test('LST_30 khách chưa đăng nhập: user null, favorites []', async () => {
      const j = await q(''); assert.equal(j.user, null); assert.deepEqual(j.favorites, []);
    });
    test('LST_31 đã đăng nhập: trả user', async () => {
      const j = (await call('GET', '/api/listings', undefined, U.alice.cookie)).json;
      assert.equal(j.user.name, 'Alice');
    });
    test('LST_32 [BẤT NHẤT] lọc legal=Sổ hồng phải khớp tin hiển thị nhãn "Sổ hồng riêng"',
      { todo: 'Tin mẫu hiển thị "Sổ hồng riêng" mặc định nhưng bộ lọc legal tìm trên dữ liệu gốc (rỗng) nên trả 0 tin' },
      async () => assert.ok((await q('?legal=' + encodeURIComponent('Sổ hồng'))).total > 0));
  });

  // ---------- Chi tiết tin ----------
  describe('GET /api/listings/:id', () => {
    test('DET_01 tin tồn tại -> 200', async () => {
      const r = await call('GET', '/api/listings/1'); assert.equal(r.status, 200); assert.equal(r.json.listing.id, 1);
    });
    test('DET_02 bổ sung giá trị mặc định cho trường thiếu', async () => {
      const l = (await call('GET', '/api/listings/1')).json.listing;
      assert.equal(l.legal, 'Sổ hồng riêng'); assert.equal(l.floor, '—'); assert.equal(l.direction, 'Liên hệ xác nhận');
      assert.equal(l.handover, 'Liên hệ xác nhận'); assert.equal(l.project, '');
    });
    test('DET_03 căn hộ mặc định project The Grove Residence', async () => {
      assert.equal((await call('GET', '/api/listings/2')).json.listing.project, 'The Grove Residence');
    });
    test('DET_04 id không tồn tại -> 404', async () => {
      const r = await call('GET', '/api/listings/9999');
      assert.equal(r.status, 404); assert.equal(r.json.error, 'Tin đăng không tồn tại hoặc chưa được duyệt.');
    });
    test('DET_05 id không phải số -> 404', async () => assert.equal((await call('GET', '/api/listings/abc')).status, 404));
    test('DET_06 tin mẫu không có chủ -> ownerName rỗng', async () => {
      assert.equal((await call('GET', '/api/listings/1')).json.listing.ownerName, '');
    });
  });

  // ---------- Đăng tin + kiểm duyệt ----------
  describe('Đăng tin và kiểm duyệt', () => {
    test('CRT_01 dữ liệu sai -> 400', async () => {
      const r = await call('POST', '/api/listings', goodListing({ price: 0 }), U.alice.cookie);
      assert.equal(r.status, 400); assert.equal(r.json.error, 'Vui lòng nhập đầy đủ thông tin hợp lệ.');
    });
    test('CRT_02 ảnh sai định dạng -> 400', async () => {
      const r = await call('POST', '/api/listings', goodListing({ images: ['data:image/gif;base64,AAA'] }), U.alice.cookie);
      assert.equal(r.status, 400); assert.match(r.json.error, /định dạng không hợp lệ/);
    });
    test('CRT_03 hơn 5 ảnh -> 400', async () => {
      const r = await call('POST', '/api/listings', goodListing({ images: Array(6).fill(PNG_1PX) }), U.alice.cookie);
      assert.equal(r.status, 400); assert.match(r.json.error, /tối đa 5 ảnh/);
    });
    test('CRT_04 đăng tin hợp lệ có ADMIN_EMAIL -> 201, status "Chờ duyệt"', async () => {
      const r = await call('POST', '/api/listings', goodListing({ images: [PNG_1PX] }), U.alice.cookie);
      assert.equal(r.status, 201); assert.equal(r.json.listing.status, 'Chờ duyệt');
      assert.equal(r.json.listing.ownerId, U.alice.id);
      assert.match(r.json.listing.images[0], /^\/uploads\/.+\.png$/);
      ids.pending = r.json.listing.id;
    });
    test('CRT_05 tin chờ duyệt chưa hiện công khai (total vẫn 8)', async () => {
      assert.equal((await call('GET', '/api/listings')).json.total, 8);
    });
    test('CRT_06 tin chờ duyệt: chi tiết công khai -> 404', async () => {
      assert.equal((await call('GET', '/api/listings/' + ids.pending)).status, 404);
    });
    test('CRT_07 chủ tin thấy tin của mình trong my-listings', async () => {
      const r = await call('GET', '/api/my-listings', undefined, U.alice.cookie);
      assert.deepEqual(r.json.listings.map((x) => x.id), [ids.pending]);
    });
    test('CRT_08 người khác không thấy tin đó trong my-listings', async () => {
      assert.deepEqual((await call('GET', '/api/my-listings', undefined, U.bob.cookie)).json.listings, []);
    });
    test('CRT_09 ảnh đã lưu truy cập được qua /uploads', async () => {
      const l = (await call('GET', '/api/my-listings', undefined, U.alice.cookie)).json.listings[0];
      const res = await fetch(S.base + l.images[0]); assert.equal(res.status, 200); assert.equal(res.headers.get('content-type'), 'image/png');
    });
  });

  describe('Kiểm duyệt của quản trị', () => {
    test('MOD_01 người thường xem hàng chờ -> 403', async () => {
      const r = await call('GET', '/api/admin', undefined, U.alice.cookie);
      assert.equal(r.status, 403); assert.equal(r.json.error, 'Chỉ tài khoản quản trị được truy cập.');
    });
    test('MOD_02 quản trị xem hàng chờ -> thấy tin chờ duyệt', async () => {
      const r = await call('GET', '/api/admin', undefined, U.admin.cookie);
      assert.equal(r.status, 200); assert.ok(r.json.listings.some((x) => x.id === ids.pending)); assert.deepEqual(r.json.reports, []);
    });
    test('MOD_03 người thường duyệt tin -> 403', async () => {
      const r = await call('PATCH', '/api/admin/listings/' + ids.pending, { status: 'Đang hiển thị' }, U.alice.cookie);
      assert.equal(r.status, 403);
    });
    test('MOD_04 quản trị: trạng thái không hợp lệ -> 400', async () => {
      const r = await call('PATCH', '/api/admin/listings/' + ids.pending, { status: 'Xoá' }, U.admin.cookie);
      assert.equal(r.status, 400); assert.equal(r.json.error, 'Trạng thái kiểm duyệt không hợp lệ.');
    });
    test('MOD_05 quản trị: tin không tồn tại -> 404', async () => {
      assert.equal((await call('PATCH', '/api/admin/listings/khong-co', { status: 'Từ chối' }, U.admin.cookie)).status, 404);
    });
    test('MOD_06 quản trị duyệt tin -> 200 và hiện công khai', async () => {
      const r = await call('PATCH', '/api/admin/listings/' + ids.pending, { status: 'Đang hiển thị' }, U.admin.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.listing.status, 'Đang hiển thị');
      assert.equal((await call('GET', '/api/listings')).json.total, 9);
    });
    test('MOD_07 tin đã duyệt: chi tiết có tên chủ tin', async () => {
      const r = await call('GET', '/api/listings/' + ids.pending);
      assert.equal(r.status, 200); assert.equal(r.json.listing.ownerName, 'Alice');
    });
    test('MOD_08 tin bị từ chối không hiện công khai', async () => {
      const created = await call('POST', '/api/listings', goodListing({ title: 'Tin sẽ bị từ chối' }), U.alice.cookie);
      ids.rejected = created.json.listing.id;
      const r = await call('PATCH', '/api/admin/listings/' + ids.rejected, { status: 'Từ chối' }, U.admin.cookie);
      assert.equal(r.json.listing.status, 'Từ chối');
      assert.equal((await call('GET', '/api/listings/' + ids.rejected)).status, 404);
      assert.equal((await call('GET', '/api/listings')).json.total, 9);
    });
  });

  // ---------- Sửa / xóa tin ----------
  describe('Sửa tin (PATCH /api/listings/:id)', () => {
    const edit = (cookie, o = {}) => call('PATCH', '/api/listings/' + ids.pending, goodListing({ title: 'Tiêu đề đã sửa', ...o }), cookie);
    test('UPD_01 tin không tồn tại -> 404', async () => {
      assert.equal((await call('PATCH', '/api/listings/khong-co', goodListing(), U.alice.cookie)).status, 404);
    });
    test('UPD_02 người khác sửa -> 403', async () => {
      const r = await edit(U.bob.cookie); assert.equal(r.status, 403); assert.equal(r.json.error, 'Bạn không có quyền sửa tin này.');
    });
    test('UPD_03 chủ tin sửa dữ liệu sai -> 400', async () => assert.equal((await edit(U.alice.cookie, { price: -5 })).status, 400));
    test('UPD_04 chủ tin sửa -> 200, tin quay lại "Chờ duyệt"', async () => {
      const r = await edit(U.alice.cookie); assert.equal(r.status, 200);
      assert.equal(r.json.listing.title, 'Tiêu đề đã sửa'); assert.equal(r.json.listing.status, 'Chờ duyệt');
      assert.ok(r.json.listing.updatedAt);
    });
    test('UPD_05 không gửi ảnh mới -> giữ ảnh cũ', async () => {
      const r = await edit(U.alice.cookie); assert.equal(r.json.listing.images.length, 1);
    });
    test('UPD_06 gửi ảnh mới -> thay ảnh cũ', async () => {
      const r = await edit(U.alice.cookie, { images: [PNG_1PX, PNG_1PX] }); assert.equal(r.json.listing.images.length, 2);
    });
    test('UPD_07 quản trị sửa tin của người khác -> 200 và KHÔNG đổi trạng thái', async () => {
      const r = await edit(U.admin.cookie, { title: 'Admin sửa' });
      assert.equal(r.status, 200); assert.equal(r.json.listing.status, 'Chờ duyệt');
    });
    test('UPD_08 quản trị duyệt lại để dùng cho các test sau', async () => {
      const r = await call('PATCH', '/api/admin/listings/' + ids.pending, { status: 'Đang hiển thị' }, U.admin.cookie);
      assert.equal(r.status, 200);
    });
  });

  describe('Yêu thích', () => {
    test('FAV_01 lưu tin không tồn tại -> 404', async () => {
      assert.equal((await call('POST', '/api/favorites', { id: 9999 }, U.bob.cookie)).status, 404);
    });
    test('FAV_02 thiếu id -> 404', async () => {
      assert.equal((await call('POST', '/api/favorites', {}, U.bob.cookie)).status, 404);
    });
    test('FAV_03 lưu tin lần đầu -> có trong danh sách', async () => {
      const r = await call('POST', '/api/favorites', { id: 1 }, U.bob.cookie);
      assert.equal(r.status, 200); assert.deepEqual(r.json.favorites, [1]);
    });
    test('FAV_04 lưu thêm tin thứ hai (id dạng chuỗi vẫn khớp)', async () => {
      const r = await call('POST', '/api/favorites', { id: '2' }, U.bob.cookie); assert.deepEqual(r.json.favorites, [1, 2]);
    });
    test('FAV_05 bấm lần nữa -> bỏ lưu', async () => {
      const r = await call('POST', '/api/favorites', { id: 1 }, U.bob.cookie); assert.deepEqual(r.json.favorites, [2]);
    });
    test('FAV_06 GET favorites trả đúng tin đã lưu', async () => {
      const r = await call('GET', '/api/favorites', undefined, U.bob.cookie);
      assert.equal(r.status, 200); assert.deepEqual(r.json.listings.map((x) => x.id), [2]);
    });
    test('FAV_07 /api/me phản ánh danh sách yêu thích', async () => {
      assert.deepEqual((await call('GET', '/api/me', undefined, U.bob.cookie)).json.favorites, [2]);
    });
    test('FAV_08 yêu thích của mỗi người độc lập', async () => {
      assert.deepEqual((await call('GET', '/api/favorites', undefined, U.alice.cookie)).json.listings, []);
    });
  });

  // ---------- Lịch hẹn ----------
  describe('Lịch hẹn xem nhà', () => {
    const book = (o, cookie = U.bob.cookie) => call('POST', '/api/appointments', { listingId: ids.pending, when: inHours(48), ...o }, cookie);
    test('APT_01 tin không tồn tại -> 404', async () => assert.equal((await book({ listingId: 9999 })).status, 404));
    test('APT_02 thiếu thời gian -> 400', async () => {
      const r = await book({ when: undefined }); assert.equal(r.status, 400); assert.equal(r.json.error, 'Chọn lịch hẹn cách hiện tại ít nhất 1 giờ.');
    });
    test('APT_03 thời gian sai định dạng -> 400', async () => assert.equal((await book({ when: 'abc' })).status, 400));
    test('APT_04 thời gian ở quá khứ -> 400', async () => assert.equal((await book({ when: inHours(-5) })).status, 400));
    test('APT_05 chỉ cách 30 phút (dưới 1 giờ) -> 400', async () => assert.equal((await book({ when: inHours(0.5) })).status, 400));
    test('APT_06 cách 2 giờ -> 201, "Chờ xác nhận"', async () => {
      const r = await book({ when: inHours(2), note: 'x'.repeat(600) });
      assert.equal(r.status, 201); assert.equal(r.json.appointment.status, 'Chờ xác nhận');
      assert.equal(r.json.appointment.note.length, 500);
      assert.equal(r.json.appointment.ownerId, U.alice.id); assert.equal(r.json.appointment.userId, U.bob.id);
      ids.apt = r.json.appointment.id;
    });
    test('APT_07 đặt thêm lịch xa hơn để kiểm tra sắp xếp', async () => {
      const r = await book({ when: inHours(1.5) }); assert.equal(r.status, 201);
    });
    test('APT_08 người đặt xem được, sắp theo thời gian tăng dần', async () => {
      const list = (await call('GET', '/api/appointments', undefined, U.bob.cookie)).json.appointments;
      assert.equal(list.length, 2);
      assert.ok(list[0].when <= list[1].when);
    });
    test('APT_09 chủ tin cũng xem được lịch hẹn', async () => {
      assert.equal((await call('GET', '/api/appointments', undefined, U.alice.cookie)).json.appointments.length, 2);
    });
    test('APT_10 người không liên quan không thấy lịch hẹn', async () => {
      assert.deepEqual((await call('GET', '/api/appointments', undefined, U.admin.cookie)).json.appointments, []);
    });
    test('APT_11 cập nhật lịch không tồn tại -> 404', async () => {
      assert.equal((await call('PATCH', '/api/appointments/khong-co', { status: 'Đã hủy' }, U.bob.cookie)).status, 404);
    });
    test('APT_12 người đặt tự xác nhận -> 403', async () => {
      const r = await call('PATCH', '/api/appointments/' + ids.apt, { status: 'Đã xác nhận' }, U.bob.cookie);
      assert.equal(r.status, 403); assert.equal(r.json.error, 'Bạn không có quyền cập nhật lịch hẹn này.');
    });
    test('APT_13 chủ tin hủy hộ -> 403', async () => {
      assert.equal((await call('PATCH', '/api/appointments/' + ids.apt, { status: 'Đã hủy' }, U.alice.cookie)).status, 403);
    });
    test('APT_14 trạng thái lạ -> 403', async () => {
      assert.equal((await call('PATCH', '/api/appointments/' + ids.apt, { status: 'Hoàn thành' }, U.alice.cookie)).status, 403);
    });
    test('APT_15 người không liên quan cập nhật -> 403', async () => {
      assert.equal((await call('PATCH', '/api/appointments/' + ids.apt, { status: 'Đã xác nhận' }, U.admin.cookie)).status, 403);
    });
    test('APT_16 chủ tin xác nhận -> 200', async () => {
      const r = await call('PATCH', '/api/appointments/' + ids.apt, { status: 'Đã xác nhận' }, U.alice.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.appointment.status, 'Đã xác nhận');
    });
    test('APT_17 người đặt hủy -> 200', async () => {
      const r = await call('PATCH', '/api/appointments/' + ids.apt, { status: 'Đã hủy' }, U.bob.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.appointment.status, 'Đã hủy');
    });
  });

  // ---------- Báo cáo tin ----------
  describe('Báo cáo tin vi phạm', () => {
    test('RPT_01 tin không tồn tại -> 404', async () => {
      assert.equal((await call('POST', '/api/reports', { listingId: 9999, reason: 'x' }, U.bob.cookie)).status, 404);
    });
    test('RPT_02 báo cáo hợp lệ -> 201', async () => {
      const r = await call('POST', '/api/reports', { listingId: 1, reason: 'y'.repeat(400) }, U.bob.cookie);
      assert.equal(r.status, 201); assert.equal(r.json.ok, true);
    });
    test('RPT_03 quản trị thấy báo cáo mới, lý do bị cắt 300 ký tự', async () => {
      const r = await call('GET', '/api/admin', undefined, U.admin.cookie);
      assert.equal(r.json.reports.length, 1); assert.equal(r.json.reports[0].reason.length, 300);
      assert.equal(r.json.reports[0].status, 'Mới'); ids.report = r.json.reports[0].id;
    });
    test('RPT_04 người thường xử lý báo cáo -> 403', async () => {
      assert.equal((await call('PATCH', '/api/admin/reports/' + ids.report, {}, U.alice.cookie)).status, 403);
    });
    test('RPT_05 báo cáo không tồn tại -> 404', async () => {
      const r = await call('PATCH', '/api/admin/reports/khong-co', {}, U.admin.cookie);
      assert.equal(r.status, 404); assert.equal(r.json.error, 'Không tìm thấy báo cáo.');
    });
    test('RPT_06 quản trị đánh dấu "Đã xem" -> 200', async () => {
      const r = await call('PATCH', '/api/admin/reports/' + ids.report, {}, U.admin.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.report.status, 'Đã xem');
    });
    test('RPT_07 báo cáo đã xem biến mất khỏi hàng chờ', async () => {
      assert.deepEqual((await call('GET', '/api/admin', undefined, U.admin.cookie)).json.reports, []);
    });
  });

  // ---------- Thanh toán mô phỏng ----------
  describe('Thanh toán (demo)', () => {
    const pay = (o, cookie = U.bob.cookie) => call('POST', '/api/payments', { listingId: 1, amount: 500000, method: 'Chuyển khoản mô phỏng', ...o }, cookie);
    test('PAY_01 tin không tồn tại -> 404', async () => assert.equal((await pay({ listingId: 9999 })).status, 404));
    test('PAY_02 số tiền 99.999 (dưới tối thiểu) -> 400', async () => {
      const r = await pay({ amount: 99999 }); assert.equal(r.status, 400); assert.match(r.json.error, /từ 100\.000 đến 1\.000\.000\.000/);
    });
    test('PAY_03 số tiền 1 tỷ + 1 (vượt tối đa) -> 400', async () => assert.equal((await pay({ amount: 1000000001 })).status, 400));
    test('PAY_04 số tiền không phải số -> 400', async () => assert.equal((await pay({ amount: 'abc' })).status, 400));
    test('PAY_05 phương thức không hợp lệ -> 400', async () => {
      const r = await pay({ method: 'Tiền mặt' }); assert.equal(r.status, 400); assert.equal(r.json.error, 'Phương thức thanh toán không hợp lệ.');
    });
    test('PAY_06 biên dưới 100.000 -> 201', async () => assert.equal((await pay({ amount: 100000 })).status, 201));
    test('PAY_07 biên trên 1.000.000.000 -> 201', async () => assert.equal((await pay({ amount: 1000000000, method: 'Ví điện tử mô phỏng' })).status, 201));
    test('PAY_08 số tiền lẻ được làm tròn', async () => {
      const r = await pay({ amount: 150000.6, method: 'Thẻ ngân hàng mô phỏng' });
      assert.equal(r.status, 201); assert.equal(r.json.payment.amount, 150001);
      assert.equal(r.json.payment.status, 'Chờ thanh toán (demo)'); ids.pay = r.json.payment.id;
    });
    test('PAY_09 lịch sử chỉ gồm giao dịch của mình, mới nhất trước', async () => {
      const list = (await call('GET', '/api/payments', undefined, U.bob.cookie)).json.payments;
      assert.equal(list.length, 3); assert.equal(list[0].id, ids.pay);
      assert.ok(list[0].createdAt >= list[1].createdAt);
    });
    test('PAY_10 người khác không thấy giao dịch của Bob', async () => {
      assert.deepEqual((await call('GET', '/api/payments', undefined, U.alice.cookie)).json.payments, []);
    });
    test('PAY_11 xác nhận giao dịch không tồn tại -> 404', async () => {
      assert.equal((await call('POST', '/api/payments/khong-co/simulate', {}, U.bob.cookie)).status, 404);
    });
    test('PAY_12 xác nhận giao dịch của người khác -> 404', async () => {
      assert.equal((await call('POST', `/api/payments/${ids.pay}/simulate`, {}, U.alice.cookie)).status, 404);
    });
    test('PAY_13 xác nhận mô phỏng -> "Đã thanh toán (mô phỏng)" + paidAt', async () => {
      const r = await call('POST', `/api/payments/${ids.pay}/simulate`, {}, U.bob.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.payment.status, 'Đã thanh toán (mô phỏng)');
      assert.ok(r.json.payment.paidAt); ids.paidAt = r.json.payment.paidAt;
    });
    test('PAY_14 xác nhận lần hai -> giữ nguyên paidAt (idempotent)', async () => {
      const r = await call('POST', `/api/payments/${ids.pay}/simulate`, {}, U.bob.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.payment.paidAt, ids.paidAt);
    });
  });

  // ---------- Xóa tin ----------
  describe('Xóa tin (DELETE /api/listings/:id)', () => {
    test('DEL_01 tin không tồn tại -> 404', async () => {
      assert.equal((await call('DELETE', '/api/listings/khong-co', undefined, U.alice.cookie)).status, 404);
    });
    test('DEL_02 người khác xóa -> 403', async () => {
      const r = await call('DELETE', '/api/listings/' + ids.pending, undefined, U.bob.cookie);
      assert.equal(r.status, 403); assert.equal(r.json.error, 'Bạn không có quyền xóa tin này.');
    });
    test('DEL_03 quản trị cũng không xóa được tin của người khác -> 403', async () => {
      assert.equal((await call('DELETE', '/api/listings/' + ids.pending, undefined, U.admin.cookie)).status, 403);
    });
    test('DEL_04 chủ tin xóa -> 200', async () => {
      const r = await call('DELETE', '/api/listings/' + ids.pending, undefined, U.alice.cookie);
      assert.equal(r.status, 200); assert.equal(r.json.ok, true);
    });
    test('DEL_05 sau khi xóa: chi tiết -> 404, my-listings không còn', async () => {
      assert.equal((await call('GET', '/api/listings/' + ids.pending)).status, 404);
      const mine = (await call('GET', '/api/my-listings', undefined, U.alice.cookie)).json.listings;
      assert.ok(!mine.some((x) => x.id === ids.pending));
    });
    test('DEL_06 xóa lần hai -> 404', async () => {
      assert.equal((await call('DELETE', '/api/listings/' + ids.pending, undefined, U.alice.cookie)).status, 404);
    });
  });

  // ---------- File tĩnh và đường dẫn ----------
  describe('File tĩnh', () => {
    test('STA_01 GET / -> trang chủ HTML', async () => {
      const r = await call('GET', '/'); assert.equal(r.status, 200); assert.match(r.type, /text\/html/);
    });
    test('STA_02 file CSS đúng Content-Type', async () => {
      const r = await call('GET', '/styles.css'); assert.equal(r.status, 200); assert.match(r.type, /text\/css/);
    });
    test('STA_03 file JS đúng Content-Type', async () => {
      const r = await call('GET', '/app.js'); assert.equal(r.status, 200); assert.match(r.type, /javascript/);
    });
    test('STA_04 file không tồn tại -> 404', async () => {
      const r = await call('GET', '/khong-co.png'); assert.equal(r.status, 404); assert.equal(r.text, 'Không tìm thấy trang.');
    });
    test('STA_05 /listing/:id trả trang chủ để chia sẻ link', async () => {
      const r = await call('GET', '/listing/1'); assert.equal(r.status, 200); assert.match(r.type, /text\/html/);
    });
    test('STA_06 chặn path traversal (%2f) -> 403', async () => {
      assert.equal((await call('GET', '/..%2fserver.js')).status, 403);
    });
    test('STA_07 không đọc được server.js qua đường dẫn thường', async () => {
      const r = await call('GET', '/../server.js'); assert.notEqual(r.status, 200);
    });
    test('STA_08 không đọc được data.json', async () => {
      const r = await call('GET', '/data.json'); assert.notEqual(r.status, 200);
    });
    test('STA_09 mọi phản hồi API đặt Cache-Control: no-store', async () => {
      const res = await fetch(S.base + '/api/maps-config'); assert.equal(res.headers.get('cache-control'), 'no-store');
    });
  });
});

// =====================================================================
// NHÓM B: server KHÔNG có ADMIN_EMAIL (tin mới hiện ngay)
// =====================================================================
describe('Server không kiểm duyệt', () => {
  let S, call, owner, other;
  before(async () => {
    S = await startServer(3102, {});
    call = api(S.base);
    const mk = async (n, e) => { const r = await call('POST', '/api/register', { name: n, email: e, phone: '0912345678', password: 'Matkhau123' }); return { cookie: r.cookie, id: r.json.user.id, role: r.json.user.role }; };
    owner = await mk('Chu Tin', `owner_${stamp}@test.com`); other = await mk('Nguoi Khac', `other_${stamp}@test.com`);
  });
  after(() => stop(S));

  test('NOADM_01 maps-config không cấu hình -> browserKey rỗng', async () => {
    assert.equal((await call('GET', '/api/maps-config')).json.browserKey, '');
  });
  test('NOADM_02 không ai có role admin', () => { assert.equal(owner.role, 'user'); });
  test('NOADM_03 đăng tin -> status "Đang hiển thị" ngay', async () => {
    const r = await call('POST', '/api/listings', goodListing(), owner.cookie);
    assert.equal(r.status, 201); assert.equal(r.json.listing.status, 'Đang hiển thị');
    assert.equal((await call('GET', '/api/listings')).json.total, 9);
  });
  test('NOADM_04 chủ tin sửa -> trạng thái giữ "Đang hiển thị"', async () => {
    const id = (await call('GET', '/api/my-listings', undefined, owner.cookie)).json.listings[0].id;
    const r = await call('PATCH', '/api/listings/' + id, goodListing({ title: 'Đã sửa' }), owner.cookie);
    assert.equal(r.status, 200); assert.equal(r.json.listing.status, 'Đang hiển thị');
  });
  test('NOADM_05 không ai vào được khu quản trị (403 kể cả chủ tin)', async () => {
    assert.equal((await call('GET', '/api/admin', undefined, owner.cookie)).status, 403);
  });
  test('NOADM_06 người khác không sửa được tin của chủ tin', async () => {
    const id = (await call('GET', '/api/my-listings', undefined, owner.cookie)).json.listings[0].id;
    assert.equal((await call('PATCH', '/api/listings/' + id, goodListing(), other.cookie)).status, 403);
  });
});
