// Kiểm tra các chức năng mới: OTP, VNPAY (cổng giả lập + IPN), xuất Excel, nhật ký email, socket.io, mã hóa.
const B = process.env.API ?? 'http://localhost:3000/api';
const ORIGIN = B.replace(/\/api\/?$/, '');
let pass = 0, fail = 0;
const ok = (c, m) => { c ? pass++ : fail++; console.log(`${c ? 'PASS' : 'FAIL'}  ${m}`); };
async function call(method, url, body, token) {
  const r = await fetch(B + url, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = t; }
  return { s: r.status, j, h: r.headers };
}
const login = async (e) => (await call('POST', '/auth/login', { email: e, password: '123456' })).j.accessToken;

// OTP
// Mỗi lần chạy tạo một bệnh nhân có tên thật; email @example.com là tên miền thử nghiệm, không gửi tới ai.
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const nam = Math.random() < 0.5;
const fullName = `${pick(['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Võ', 'Đặng', 'Bùi'])} ${pick(nam ? ['Văn', 'Minh', 'Quốc', 'Đức'] : ['Thị', 'Ngọc', 'Thu', 'Mỹ'])} ${pick(nam ? ['Khoa', 'Phát', 'Thịnh', 'Huy', 'Lâm'] : ['Uyên', 'Ngân', 'Tâm', 'Hương', 'Loan'])}`;
const email = `benhnhan${Date.now()}@example.com`;
const dob = `${1960 + Math.floor(Math.random() * 45)}-${String(1 + Math.floor(Math.random() * 12)).padStart(2, '0')}-${String(1 + Math.floor(Math.random() * 28)).padStart(2, '0')}`;
const reg = { email, phone: `08${String(Date.now()).slice(-8)}`, password: '123456', fullName, dob, gender: nam ? 'NAM' : 'NU', consent: true };
// Khi đã cấu hình SMTP thật, máy chủ gửi mã qua email và không trả devCode: bỏ qua phần OTP
// (để không gửi thư tới địa chỉ thử nghiệm). Phần này chỉ chạy ở chế độ chưa có SMTP.
const fsx = await import('node:fs');
const envUrl = new URL('../.env', import.meta.url);
const smtpOn = fsx.existsSync(envUrl) && /^\s*SMTP_HOST\s*=\s*"?[^"\s]/m.test(fsx.readFileSync(envUrl, 'utf8'));
let r;
if (smtpOn) {
  console.log('BỎ QUA  phần OTP: đang dùng email thật (SMTP), mã không trả về để kiểm tra tự động');
  r = await call('POST', '/auth/register', { ...reg, otp: '000000' });
  ok(r.s === 400, `đăng ký không có OTP hợp lệ bị chặn (${r.j.message})`);
} else {
  r = await call('POST', '/auth/register', { ...reg, otp: '000000' });
  ok(r.s === 400, `đăng ký thiếu OTP hợp lệ bị chặn (${r.j.message})`);
  r = await call('POST', '/auth/otp', { email });
  ok(r.s === 201 && /^\d{6}$/.test(r.j.devCode), `gửi OTP, devCode=${r.j.devCode}`);
  const code = r.j.devCode;
  r = await call('POST', '/auth/otp', { email });
  ok(r.s === 400, 'gửi lại trong 60 giây bị chặn');
  r = await call('POST', '/auth/register', { ...reg, otp: code === '111111' ? '222222' : '111111' });
  ok(r.s === 400 && /không đúng/.test(r.j.message), 'OTP sai bị từ chối');
  r = await call('POST', '/auth/register', { ...reg, otp: code });
  ok(r.s === 201, `OTP đúng → đăng ký thành công (${r.s})`);
  r = await call('POST', '/auth/register', { ...reg, otp: code });
  ok(r.s === 400, 'dùng lại email/OTP bị chặn');
}

// VNPAY
const lt = await login('letan@phongkham.vn');
const admin = await login('admin@phongkham.vn');
// Tạo một hóa đơn chờ thu bằng luồng thật: vãng lai → bác sĩ Bình khám → kết thúc (không kê đơn).
let createdInvoiceId = null;
{
  const binh = await login('bs.binh@phongkham.vn');
  const docs = (await call('GET', '/catalog/doctors', null, lt)).j;
  const binhDoc = docs.find((d) => d.fullName.includes('Bình'));
  const binhId = binhDoc.id;
  const rooms = (await call('GET', '/catalog/rooms', null, lt)).j;
  const binhRoom = rooms.find((r) => r.type === 'EXAM' && r.status === 'ACTIVE' && r.specialtyId === binhDoc.specialtyId);
  const pts = (await call('GET', '/reception/patients?q=BN0000', null, lt)).j;
  const list = Array.isArray(pts) ? pts : pts.items;
  let v;
  for (const p of list.slice(5)) {
    const w = await call('POST', '/reception/walk-in', { patientId: p.id, doctorId: binhId, ...(binhRoom ? { roomId: binhRoom.id } : {}) }, lt);
    if (w.s < 300) { v = w.j; break; }
  }
  if (!v?.id) throw new Error('Không tạo được lượt khám vãng lai cho bác sĩ Bình');
  console.log('  lượt vãng lai:', v?.id, v?.patient?.fullName);
  const qd = (await call('GET', '/doctor/queue', null, binh)).j;
  for (const o of (qd.others ?? []).filter((o) => o.status === 'IN_EXAM')) await call('POST', `/doctor/visits/${o.id}/requeue`, null, binh);
  console.log('  call', (await call('POST', `/doctor/visits/${v.id}/call`, null, binh)).s);
  console.log('  record', (await call('PUT', `/doctor/visits/${v.id}/record`, { pulse: 80, symptoms: 'Mệt mỏi', icd10: 'R53', diagnosis: 'Mệt mỏi', advice: 'Nghỉ ngơi' }, binh)).s);
  const f = await call('POST', `/doctor/visits/${v.id}/finish`, {}, binh);
  console.log('  finish', f.s, f.s >= 300 ? f.j : '');
  createdInvoiceId = f.j?.invoice?.id ?? null;
}
const invRes = createdInvoiceId ? await call('GET', `/reception/invoices/${createdInvoiceId}`, null, lt) : null;
const inv = invRes?.s === 200 && invRes.j.total - invRes.j.discount > 0 ? invRes.j : null;
console.log('  hóa đơn tạo mới:', inv?.id, inv?.total);
if (inv) {
  r = await call('POST', '/payments/vnpay/create', { invoiceId: inv.id }, lt);
  ok(r.s === 201 && r.j.url.includes('vnp_SecureHash='), `tạo link VNPAY (mock=${r.j.mock}) ${r.j.txnRef}`);
  const query = r.j.url.split('?')[1];
  const q = Object.fromEntries(new URLSearchParams(query));
  ok(q.vnp_Amount === String((inv.total - inv.discount) * 100), 'vnp_Amount = số tiền × 100');
  // IPN chữ ký sai
  const bad = new URLSearchParams({ ...q, vnp_ResponseCode: '00', vnp_TransactionStatus: '00', vnp_SecureHash: 'ab'.repeat(64) });
  r = await call('GET', '/payments/vnpay/ipn?' + bad.toString());
  ok(r.j.RspCode === '97', 'IPN sai chữ ký → 97');
  // Sửa số tiền trong link → chữ ký sai
  const tampered = new URLSearchParams({ ...q, vnp_Amount: '100' });
  r = await call('POST', '/payments/vnpay/mock-pay', { query: tampered.toString(), success: true });
  ok(r.s === 400, 'link bị sửa số tiền → từ chối');
  // Thanh toán thất bại trước
  r = await call('POST', '/payments/vnpay/mock-pay', { query, success: false });
  ok(r.s === 201 && r.j.ipn.RspCode === '00', 'khách hủy thanh toán → IPN ghi FAILED');
  let st = (await call('GET', `/payments/vnpay/status?txnRef=${q.vnp_TxnRef}`, null, lt)).j;
  ok(st.status === 'FAILED' && st.invoiceStatus === 'PENDING', `trạng thái: ${st.status}/${st.invoiceStatus}`);
  // Link mới, thành công
  r = await call('POST', '/payments/vnpay/create', { invoiceId: inv.id }, lt);
  const q2s = r.j.url.split('?')[1]; const q2 = Object.fromEntries(new URLSearchParams(q2s));
  r = await call('POST', '/payments/vnpay/mock-pay', { query: q2s, success: true });
  ok(r.j.ipn.RspCode === '00', 'thanh toán thành công → IPN 00');
  const retUrl = r.j.returnUrl;
  st = (await call('GET', `/payments/vnpay/status?txnRef=${q2.vnp_TxnRef}`, null, lt)).j;
  ok(st.status === 'SUCCESS' && st.invoiceStatus === 'PAID', `hóa đơn đã thu: ${st.status}/${st.invoiceStatus}`);
  // IPN gửi lại (idempotent)
  const ipnQs = retUrl.split('?')[1];
  r = await call('GET', '/payments/vnpay/ipn?' + ipnQs);
  ok(r.j.RspCode === '02', 'IPN gửi lại → 02 (không ghi nhận 2 lần)');
  // IPN sai số tiền
  const p = Object.fromEntries(new URLSearchParams(ipnQs));
  r = await call('GET', '/payments/vnpay/ipn?' + new URLSearchParams({ ...p, vnp_TxnRef: 'KHONGCO' }).toString());
  ok(r.j.RspCode === '97', 'IPN đổi txnRef mà không ký lại → 97');
  // Return URL
  r = await fetch(retUrl.replace(/^https?:\/\/[^/]+/, ORIGIN), { redirect: 'manual' });
  ok(r.status === 302 && r.headers.get('location').includes('paid=1'), `ReturnUrl → ${r.headers.get('location')}`);
  r = await call('POST', '/payments/vnpay/create', { invoiceId: inv.id }, lt);
  ok(r.s === 400, 'không tạo link cho hóa đơn đã thu');
} else ok(false, 'không có hóa đơn chờ thu để thử VNPAY');
r = await call('POST', '/payments/vnpay/create', { invoiceId: 1 }, await login('benhnhan@phongkham.vn'));
ok(r.s === 403, 'bệnh nhân không được tạo link thu tiền');

// Excel
const x = await fetch(B + '/admin/reports/export', { headers: { Authorization: `Bearer ${admin}` } });
const buf = Buffer.from(await x.arrayBuffer());
ok(x.status === 200 && buf.slice(0, 2).toString() === 'PK' && buf.length > 5000, `xuất Excel ${buf.length} byte, ${x.headers.get('content-disposition')}`);



// Email log
r = await call('GET', '/admin/emails', null, admin);
ok(r.s === 200 && r.j.some((e) => e.kind === 'OTP'), `nhật ký email: ${r.j.length} thư (${[...new Set(r.j.map((e) => e.kind))].join(', ')})`);

// Thống kê với dữ liệu mới
r = await call('GET', '/admin/stats', null, admin);
ok(r.j.totals.visits > 100, `thống kê 30 ngày: ${r.j.totals.visits} lượt, doanh thu ${r.j.totals.revenue.toLocaleString('vi-VN')}đ`);

// Mã hóa số định danh: API trả bản rõ
r = await call('GET', '/reception/patients?q=BN0000', null, lt);
const withId = (Array.isArray(r.j) ? r.j : r.j.items ?? []).find((p) => p.nationalId);
ok(withId && /^\d{12}$/.test(withId.nationalId), `số định danh giải mã khi trả về: ${withId?.code} ${withId?.nationalId}`);

// Socket.IO handshake
r = await fetch(`${ORIGIN}/socket.io/?EIO=4&transport=polling`);
ok(r.status === 200, `socket.io polling handshake ${r.status}`);

console.log(`\n${pass} PASS, ${fail} FAIL`);
process.exit(fail ? 1 : 0);
