// Kiểm thử trọn luồng khám 9 bước qua API. Chạy khi máy chủ đang chạy: node scripts/e2e-flow.mjs
const BASE = process.env.API ?? 'http://localhost:3000/api';
let failures = 0;

async function call(token, method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}
async function ok(token, method, path, body) {
  const r = await call(token, method, path, body);
  if (r.status >= 400) throw new Error(`${method} ${path} -> ${r.status} ${JSON.stringify(r.data)}`);
  return r.data;
}
function check(name, cond, extra = '') {
  console.log(`${cond ? 'ĐẠT ' : 'LỖI '} ${name}${extra ? ' — ' + extra : ''}`);
  if (!cond) failures++;
}
const login = async (email) => (await ok(null, 'POST', '/auth/login', { email, password: '123456' })).accessToken;
const today = new Date(Date.now() + 7 * 3600_000).toISOString().slice(0, 10);

const [pat, rec, docAn, docXn, ph, admin] = await Promise.all(
  ['benhnhan', 'letan', 'bs.an', 'bs.xn', 'duocsi', 'admin'].map((u) => login(`${u}@phongkham.vn`)),
);

// Phân quyền
check('Bệnh nhân không gọi được API lễ tân', (await call(pat, 'GET', '/reception/patients')).status === 403);
check('Chưa đăng nhập bị từ chối', (await call(null, 'GET', '/me/profiles')).status === 401);
const others = await ok(rec, 'GET', '/reception/patients?q=BN000003');
check('Bệnh nhân A không xem được lịch sử của bệnh nhân B', (await call(pat, 'GET', `/me/profiles/${others[0].id}/history`)).status === 403);

// 1. Bệnh nhân đặt lịch: tìm ngày mai có giờ trống của bác sĩ An
const profiles = await ok(pat, 'GET', '/me/profiles');
const doctors = await ok(pat, 'GET', '/catalog/doctors');
const an = doctors.find((d) => d.fullName === 'Nguyễn Văn An');
const days = await ok(pat, 'GET', `/catalog/doctors/${an.id}/days`);
const day = days.find((d) => d > today);
const slots = (await ok(pat, 'GET', `/catalog/doctors/${an.id}/slots?date=${day}`)).filter((s) => s.available);
const booked = await ok(pat, 'POST', '/me/appointments', { patientId: profiles[1].id, doctorId: an.id, date: day, slot: slots[0].slot, reason: 'Thử đặt lịch' });
check('BN3 Đặt lịch', booked.status === 'BOOKED', `${day} ${slots[0].slot}`);
const busyIds = new Set((await ok(rec, 'GET', `/reception/appointments?date=${day}`)).filter((a) => a.status !== 'CANCELLED').map((a) => a.patient.id ?? a.patientId));
const free = (await ok(rec, 'GET', '/reception/patients?q=BN0000')).find((p) => !p.accountId && !busyIds.has(p.id));
const dup = await call(rec, 'POST', '/reception/appointments', { patientId: free.id, doctorId: an.id, date: day, slot: slots[0].slot });
check('Quy tắc 1: hai người cùng khung giờ thì người sau bị từ chối', dup.status === 409, dup.data?.message);
const dup2 = await call(pat, 'POST', '/me/appointments', { patientId: profiles[1].id, doctorId: an.id, date: day, slot: slots[1].slot });
check('Quy tắc 2: một lịch mỗi chuyên khoa mỗi ngày', dup2.status === 409);
const cancel = await call(pat, 'POST', `/me/appointments/${booked.id}/cancel`, { reason: 'Bận việc' });
check('BN4 Hủy lịch', cancel.status < 400 && cancel.data.status === 'CANCELLED');
const reopened = (await ok(pat, 'GET', `/catalog/doctors/${an.id}/slots?date=${day}`)).find((s) => s.slot === slots[0].slot);
check('BN4: khung giờ được mở lại ngay', reopened.available);

// 2. Lễ tân tiếp nhận lịch hẹn hôm nay của Trần Thị Hoa
const appts = await ok(rec, 'GET', `/reception/appointments?date=${today}`);
const hoaAppt = appts.find((a) => a.patient.code === 'BN000001' && a.status === 'BOOKED');
const rooms = await ok(rec, 'GET', '/catalog/rooms');
const anRoom = rooms.find((r) => r.type === 'EXAM' && r.status === 'ACTIVE' && r.specialtyId === an.specialtyId);
// Lần chạy đầu: tiếp nhận lịch hẹn. Các lần sau lịch đã dùng (hoặc Chủ nhật không có ca): tiếp nhận vãng lai kèm phòng khám.
const hoa = (await ok(rec, 'GET', '/reception/patients?q=BN000001'))[0];
const visit = hoaAppt
  ? await ok(rec, 'POST', `/reception/appointments/${hoaAppt.id}/check-in`, anRoom ? { roomId: anRoom.id } : {})
  : await ok(rec, 'POST', '/reception/walk-in', { patientId: hoa.id, doctorId: an.id, ...(anRoom ? { roomId: anRoom.id } : {}) });
check('LT3 Tiếp nhận: tạo lượt khám, cấp số', visit.status === 'WAITING' && visit.queueNo > 0, `phòng ${visit.room.code}, số ${visit.queueNo}`);
const st = await ok(pat, 'GET', '/me/status');
check('BN5 Bệnh nhân thấy số thứ tự', st.visits.some((v) => v.id === visit.id));

// 3. Bác sĩ khám
const busy = await ok(docAn, 'GET', '/doctor/queue');
for (const v of busy.others.filter((o) => o.status === 'IN_EXAM')) await ok(docAn, 'POST', `/doctor/visits/${v.id}/requeue`);
await ok(docAn, 'POST', `/doctor/visits/${visit.id}/call`);
await ok(docAn, 'PUT', `/doctor/visits/${visit.id}/record`, { pulse: 80, temperature: 37.2, bloodPressure: '120/80', weight: 52, symptoms: 'Đau thượng vị, ợ chua' });
const detail = await ok(docAn, 'GET', `/doctor/visits/${visit.id}`);
check('BS2 Bệnh sử có lần khám trước', detail.history.length > 0);

// 4-5. Chỉ định cận lâm sàng, thu tiền trước
const services = await ok(docAn, 'GET', '/catalog/services');
const cbc = services.find((s) => s.name.startsWith('Tổng phân tích tế bào máu'));
const labRes = await ok(docAn, 'POST', `/doctor/visits/${visit.id}/lab-orders`, { serviceIds: [cbc.id] });
check('BS4 Chỉ định -> hóa đơn cận lâm sàng tự lập', labRes.invoice.total === cbc.price);
const xnBefore = await ok(docXn, 'GET', '/doctor/lab-orders');
check('Bác sĩ CLS chưa thấy phiếu khi chưa thu tiền', !xnBefore.some((o) => o.visitId === visit.id));
await ok(rec, 'POST', `/reception/invoices/${labRes.invoice.id}/pay-cash`);
const again = await call(rec, 'POST', `/reception/invoices/${labRes.invoice.id}/pay-cash`);
check('Không ghi nhận tiền hai lần', again.status === 400);

// 6. Làm cận lâm sàng, có kết quả -> quay lại bác sĩ, ưu tiên
const xn = await ok(docXn, 'GET', '/doctor/lab-orders');
const order = xn.find((o) => o.visitId === visit.id);
check('Bác sĩ CLS thấy phiếu đã thu tiền', !!order);
await ok(docXn, 'POST', `/doctor/lab-orders/${order.id}/result`, { resultValues: 'WBC 7.2; RBC 4.5; HGB 130', conclusion: 'Trong giới hạn bình thường' });
const q2 = await ok(docAn, 'GET', '/doctor/queue');
const pos = q2.waiting.findIndex((w) => w.id === visit.id);
check('Đủ kết quả -> Chờ khám, ưu tiên đầu hàng', pos >= 0 && q2.waiting[pos].priority === 1 && q2.waiting.slice(0, pos).every((w) => w.priority <= 1), `vị trí ${pos + 1}/${q2.waiting.length}`);

// 7. Chẩn đoán, kê đơn
await ok(docAn, 'POST', `/doctor/visits/${visit.id}/call`);
await ok(docAn, 'PUT', `/doctor/visits/${visit.id}/record`, { pulse: 80, symptoms: 'Đau thượng vị, ợ chua', icd10: 'J00', diagnosis: 'Viêm mũi họng cấp', advice: 'Nghỉ ngơi' });
const meds = await ok(docAn, 'GET', '/catalog/medicines');
const amox = meds.find((m) => m.name === 'Amoxicillin');
const ome = meds.find((m) => m.name === 'Omeprazole');
const para = meds.find((m) => m.name === 'Paracetamol');
const blockedAcute = await call(docAn, 'PUT', `/doctor/visits/${visit.id}/prescription`, { items: [{ medicineId: ome.id, dosePerTime: 1, timesPerDay: 1, days: 45 }] });
check('Bệnh cấp tính (J00) kê 45 ngày bị chặn', blockedAcute.status === 400, blockedAcute.data?.message);
await ok(docAn, 'PUT', `/doctor/visits/${visit.id}/record`, { pulse: 80, symptoms: 'Đau thượng vị, ợ chua', icd10: 'K21.9', diagnosis: 'Trào ngược dạ dày thực quản', advice: 'Ăn chậm, tránh đồ cay' });
const warn = await call(docAn, 'PUT', `/doctor/visits/${visit.id}/prescription`, { items: [{ medicineId: amox.id, dosePerTime: 1, timesPerDay: 2, days: 5 }] });
check('Cảnh báo dị ứng, bắt ghi lý do', warn.status === 400 && warn.data.warnings?.length === 1, warn.data.warnings?.[0]?.message);
const dupPrior = await call(docAn, 'PUT', `/doctor/visits/${visit.id}/prescription`, { items: [{ medicineId: ome.id, dosePerTime: 1, timesPerDay: 1, days: 14 }] });
check('Cảnh báo trùng hoạt chất với thuốc đang dùng, bắt ghi lý do', dupPrior.status === 400 && dupPrior.data?.warnings?.length >= 1, dupPrior.data?.warnings?.[0]?.message);
const tooLong = await call(docAn, 'PUT', `/doctor/visits/${visit.id}/prescription`, { items: [{ medicineId: ome.id, dosePerTime: 1, timesPerDay: 1, days: 45, overrideReason: 'Tiếp tục phác đồ GERD mạn tính' }] });
check('Quá 30 ngày bị chặn (K21 nằm trong danh mục 90 ngày nên vẫn cho)', tooLong.status < 400);
const rx = await ok(docAn, 'PUT', `/doctor/visits/${visit.id}/prescription`, {
  items: [
    { medicineId: ome.id, dosePerTime: 1, timesPerDay: 1, days: 14, overrideReason: 'Tiếp tục điều trị triệu chứng' },
    { medicineId: para.id, dosePerTime: 1, timesPerDay: 2, days: 3, overrideReason: 'Tiếp tục điều trị triệu chứng' },
  ],
});
check('BS6 Kê đơn', rx.prescription.items.length === 2);
const examSvc = services.find((s) => s.type === 'EXAM' && s.specialtyId === an.specialtyId) ?? services.find((s) => s.type === 'EXAM');
const examFee = examSvc ? examSvc.price : 0;
const fin = await ok(docAn, 'POST', `/doctor/visits/${visit.id}/finish`, {});
check('Kết thúc khám -> hóa đơn cuối lượt = khám + thuốc', fin.invoice.total === examFee + 14 * ome.price + 6 * para.price, String(fin.invoice.total));

// 8. Thu tiền cuối lượt: bệnh nhân chỉ mua Omeprazole
const inv = await ok(rec, 'GET', `/reception/invoices/${fin.invoice.id}`);
const omeItem = inv.visit.prescription.items.find((i) => i.medicineId === ome.id);
const inv2 = await ok(rec, 'POST', `/reception/invoices/${fin.invoice.id}/purchase`, { itemIds: [omeItem.id] });
check('Mua một phần: hóa đơn chỉ tính phần mua', inv2.total === examFee + 14 * ome.price);
await ok(rec, 'POST', `/reception/invoices/${inv2.id}/pay-cash`);
const stockMid = (await ok(ph, 'GET', '/pharmacy/stock')).find((m) => m.id === ome.id);
check('Thu tiền -> kho giữ chỗ', stockMid.reserved >= 14);

// 9. Phát thuốc
const pending = await ok(ph, 'GET', '/pharmacy/prescriptions');
const myRx = pending.find((p) => p.visit.id === visit.id);
check('DS1 Đơn chờ phát kèm dị ứng', myRx?.visit.patient.allergies?.includes('Penicillin'));
const disp = await ok(ph, 'POST', `/pharmacy/prescriptions/${myRx.id}/dispense`);
check('DS2 Phát thuốc theo lô', disp.picked.length >= 1, disp.picked.map((p) => `${p.lotNo}×${p.quantity}`).join(', '));
const hist = await ok(pat, 'GET', `/me/profiles/${profiles[0].id}/history`);
const done = hist.find((h) => h.id === visit.id);
check('Lượt khám Hoàn tất, bệnh án khóa, bệnh nhân xem được', done?.status === 'COMPLETED' && done.record.locked && done.labOrders.length === 1);

// Quản trị
const stats = await ok(admin, 'GET', '/admin/stats');
check('QT5 Báo cáo có doanh thu', stats.totals.revenue > 0, `${stats.totals.revenue.toLocaleString('vi-VN')}đ`);
const logs = await ok(admin, 'GET', '/admin/audit');
check('HT2 Nhật ký ghi lần xem bệnh án', logs.some((l) => l.action === 'VIEW' && l.entity === 'MedicalRecord'));

console.log(failures ? `\n${failures} kiểm tra LỖI` : '\nTất cả kiểm tra ĐẠT');
process.exit(failures ? 1 : 0);
