// Test tự động: Đăng ký / Đăng nhập / Phiên đăng nhập
// Chạy: npm test   (cần Node 18+, không cần cài thư viện)
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const path = require('node:path');

const PORT = 3100;
const BASE = `http://127.0.0.1:${PORT}`;
let server;
const stamp = Date.now();
const email = (tag) => `${tag}_${stamp}@test.com`;
const MAIN = email('main');
const OK = { name: 'Nguyen Van A', phone: '0912345678', password: 'Matkhau123' };
const MSG_REG = 'Nhập tên, email hợp lệ, số điện thoại và mật khẩu ít nhất 8 ký tự.';
const MSG_LOG = 'Email hoặc mật khẩu chưa chính xác.';

async function call(method, url, body, cookie) {
  const headers = { 'Content-Type': 'application/json' };
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(BASE + url, {
    method, headers,
    body: body === undefined ? undefined : (typeof body === 'string' ? body : JSON.stringify(body)),
  });
  const json = await res.json();
  const setCookie = res.headers.get('set-cookie') || '';
  return { status: res.status, json, setCookie, cookie: setCookie.split(';')[0] };
}
const reg = (o) => call('POST', '/api/register', { ...OK, ...o });
const login = (o) => call('POST', '/api/login', o);

before(async () => {
  server = spawn(process.execPath, ['server.js'], {
    cwd: path.join(__dirname, '..'),
    env: { ...process.env, PORT: String(PORT) },
    stdio: 'ignore',
  });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + '/api/maps-config'); return; } catch { await new Promise(r => setTimeout(r, 100)); }
  }
  throw new Error('Server không khởi động được');
});
after(() => server && server.kill());

// ---------- ĐĂNG KÝ ----------
test('REG_01 đăng ký hợp lệ -> 201, không lộ hash, có cookie HttpOnly', async () => {
  const r = await reg({ email: MAIN });
  assert.equal(r.status, 201);
  assert.equal(r.json.user.email, MAIN);
  for (const k of ['password', 'hash', 'salt']) assert.ok(!(k in r.json.user));
  assert.match(r.setCookie, /an_cu_session=/);
  assert.match(r.setCookie, /HttpOnly/);
});
test('REG_02 email trùng -> 409', async () => {
  const r = await reg({ email: MAIN });
  assert.equal(r.status, 409);
  assert.equal(r.json.error, 'Email này đã được đăng ký.');
});
test('REG_03 email trùng khác hoa/thường -> 409', async () => {
  assert.equal((await reg({ email: MAIN.toUpperCase() })).status, 409);
});
test('REG_04 tên 1 ký tự -> 400', async () => {
  const r = await reg({ email: email('r04'), name: 'A' });
  assert.equal(r.status, 400); assert.equal(r.json.error, MSG_REG);
});
test('REG_05 tên toàn dấu cách -> 400', async () => {
  assert.equal((await reg({ email: email('r05'), name: '     ' })).status, 400);
});
test('REG_06 tên đúng 2 ký tự -> 201', async () => {
  assert.equal((await reg({ email: email('r06'), name: 'An' })).status, 201);
});
test('REG_07 email thiếu @ -> 400', async () => {
  assert.equal((await reg({ email: 'khongcoat.com' })).status, 400);
});
test('REG_08 email thiếu phần miền -> 400', async () => {
  assert.equal((await reg({ email: 'abc@test' })).status, 400);
});
test('REG_09 mật khẩu 7 ký tự -> 400', async () => {
  assert.equal((await reg({ email: email('r09'), password: '1234567' })).status, 400);
});
test('REG_10 mật khẩu 8 ký tự -> 201', async () => {
  assert.equal((await reg({ email: email('r10'), password: '12345678' })).status, 201);
});
test('REG_11 SĐT 7 ký tự -> 400', async () => {
  assert.equal((await reg({ email: email('r11'), phone: '1234567' })).status, 400);
});
test('REG_12 SĐT có chữ -> 400', async () => {
  assert.equal((await reg({ email: email('r12'), phone: '09123abc78' })).status, 400);
});
test('REG_13 SĐT 8 số -> 201', async () => {
  assert.equal((await reg({ email: email('r13'), phone: '12345678' })).status, 201);
});
test('REG_14 body rỗng -> 400', async () => {
  assert.equal((await call('POST', '/api/register', {})).status, 400);
});
test('REG_15 JSON sai cú pháp -> 400', async () => {
  const r = await call('POST', '/api/register', '{"name": "A", ');
  assert.equal(r.status, 400); assert.equal(r.json.error, 'Dữ liệu không hợp lệ');
});
test('REG_16 mật khẩu 8 dấu cách phải bị từ chối (400) [SẼ FAIL: lỗi thật của phần mềm]', async () => {
  const r = await reg({ email: email('r16'), password: '        ' });
  assert.equal(r.status, 400, `Server trả ${r.status}: mật khẩu toàn dấu cách vẫn được chấp nhận`);
});

// ---------- ĐĂNG NHẬP ----------
test('LOG_01 đăng nhập đúng -> 200 + cookie', async () => {
  const r = await login({ email: MAIN, password: OK.password });
  assert.equal(r.status, 200); assert.equal(r.json.user.email, MAIN);
  assert.match(r.setCookie, /an_cu_session=/);
});
test('LOG_02 email viết HOA -> 200', async () => {
  assert.equal((await login({ email: MAIN.toUpperCase(), password: OK.password })).status, 200);
});
test('LOG_03 email thừa dấu cách -> 200', async () => {
  assert.equal((await login({ email: `  ${MAIN}  `, password: OK.password })).status, 200);
});
test('LOG_04 sai mật khẩu -> 401', async () => {
  const r = await login({ email: MAIN, password: 'SaiMatKhau1' });
  assert.equal(r.status, 401); assert.equal(r.json.error, MSG_LOG);
});
test('LOG_05 email không tồn tại -> 401', async () => {
  const r = await login({ email: email('khongco'), password: OK.password });
  assert.equal(r.status, 401); assert.equal(r.json.error, MSG_LOG);
});
test('LOG_06 mật khẩu rỗng -> 401', async () => {
  assert.equal((await login({ email: MAIN, password: '' })).status, 401);
});
test('LOG_07 thiếu password -> 401', async () => {
  assert.equal((await login({ email: MAIN })).status, 401);
});
test('LOG_08 body rỗng -> 401', async () => {
  assert.equal((await login({})).status, 401);
});
test('LOG_09 JSON sai cú pháp -> 400', async () => {
  const r = await call('POST', '/api/login', '{"email": ');
  assert.equal(r.status, 400); assert.equal(r.json.error, 'Dữ liệu không hợp lệ');
});
test('LOG_10 sai email và sai mật khẩu cùng thông báo', async () => {
  const a = await login({ email: MAIN, password: 'Sai12345' });
  const b = await login({ email: email('khongco2'), password: OK.password });
  assert.equal(a.json.error, b.json.error);
});

// ---------- PHIÊN ĐĂNG NHẬP ----------
test('SES_02..06 luồng phiên: me -> my-listings -> logout -> me -> my-listings', async () => {
  const { cookie } = await login({ email: MAIN, password: OK.password });
  const me = await call('GET', '/api/me', undefined, cookie);
  assert.equal(me.status, 200); assert.notEqual(me.json.user, null);           // SES_02
  const mine = await call('GET', '/api/my-listings', undefined, cookie);
  assert.equal(mine.status, 200); assert.ok(Array.isArray(mine.json.listings)); // SES_03
  const out = await call('POST', '/api/logout', {}, cookie);
  assert.equal(out.status, 200); assert.equal(out.json.ok, true);               // SES_04
  const me2 = await call('GET', '/api/me', undefined, cookie);
  assert.equal(me2.json.user, null);                                            // SES_05
  const mine2 = await call('GET', '/api/my-listings', undefined, cookie);
  assert.equal(mine2.status, 401);                                              // SES_06
});
