/*
 * Tạo lịch hẹn cho NGÀY HÔM NAY để demo (chạy lại vào đúng ngày demo):   npm run demo:today
 * - Chỉ thêm, không xóa. Chạy lại nhiều lần thì chỉ bổ sung vào khung giờ còn trống.
 * - Giữ đúng quy tắc: không trùng khung giờ của bác sĩ, mỗi hồ sơ một lịch / chuyên khoa / ngày,
 *   chỉ đặt trong giờ bác sĩ có lịch làm việc.
 * - Khung giờ đã qua: một số lịch "Đã hủy" (có lý do), còn lại "Đã đặt" (đến muộn, vẫn tiếp nhận được).
 * - Thiếu hồ sơ thì tạo thêm bệnh nhân mới (số định danh mã hóa như máy chủ).
 * Cần chạy "npm run build" trước ít nhất một lần (dùng hàm mã hóa trong dist/).
 */
const fs = require('fs');
const path = require('path');

const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}
const { PrismaClient } = require('@prisma/client');
const { encryptText } = require('../dist/common/crypto');
const prisma = new PrismaClient();

const PER_DOCTOR = Number(process.argv[2]) || 6;
const pad = (n) => String(n).padStart(2, '0');
const now = new Date();
const today = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
const nowMin = now.getHours() * 60 + now.getMinutes();
const rand = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const shuffle = (a) => a.map((x) => [Math.random(), x]).sort((p, q) => p[0] - q[0]).map((p) => p[1]);
const toMin = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));

const REASONS = {
  'Tai Mũi Họng tổng quát': ['Đau họng, nuốt vướng', 'Khàn tiếng', 'Ho khan, vướng họng', 'Hắt hơi, ngạt mũi', 'Nóng rát họng', 'Khám tai mũi họng định kỳ'],
  'Tai Mũi Họng trẻ em': ['Sốt, ho, sổ mũi', 'Bé ngủ ngáy, thở miệng', 'Bé kéo tai, quấy khóc', 'Đau họng, sốt cao', 'Tái khám viêm tai giữa'],
  'Mũi xoang': ['Chảy mũi đặc, đau vùng má', 'Ngạt mũi kéo dài', 'Viêm xoang tái phát', 'Chảy máu mũi', 'Tái khám viêm xoang'],
  'Tai - Thính học': ['Ù tai', 'Đau tai, nghe kém', 'Chóng mặt khi xoay đầu', 'Nghe kém dần', 'Ngứa tai, chảy dịch tai'],
};
const CANCEL = ['Bận việc đột xuất', 'Đã đỡ, không cần khám', 'Đổi sang ngày khác', 'Con ốm, không đi được'];

async function newPatient(child) {
  const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Phan', 'Vũ', 'Đặng', 'Bùi', 'Đỗ', 'Ngô', 'Trịnh', 'Mai', 'Tạ'];
  const nam = Math.random() < 0.5;
  const fullName = `${pick(ho)} ${pick(nam ? ['Văn', 'Minh', 'Hữu', 'Gia', 'Đức', 'Tiến'] : ['Thị', 'Ngọc', 'Khánh', 'Bảo', 'Thùy', 'Hồng'])} ${pick(nam ? ['Hùng', 'Khôi', 'Toàn', 'Hưng', 'Đạt', 'Kiên', 'Lộc', 'Tài'] : ['Ngân', 'Thư', 'Vân', 'Hằng', 'Nhi', 'Dung', 'Châu', 'Mai'])}`;
  const year = child ? rand(2014, 2023) : rand(1955, 2004);
  const last = await prisma.patient.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
  const nid = child ? null : `0${pad(rand(1, 96))}${nam ? (year < 2000 ? 0 : 2) : year < 2000 ? 1 : 3}${String(year).slice(2)}${rand(100000, 999999)}`;
  return prisma.patient.create({
    data: {
      code: `BN${String((last?.id ?? 0) + 1).padStart(6, '0')}`,
      fullName,
      dob: new Date(Date.UTC(year, rand(0, 11), rand(1, 28))),
      gender: nam ? 'NAM' : 'NU',
      phone: `09${rand(10000000, 99999999)}`,
      nationalId: encryptText(nid),
      address: `Số ${rand(1, 250)} ${pick(['đường Lê Thanh Nghị, Phường Bạch Mai', 'đường Đại Cồ Việt, Phường Hai Bà Trưng', 'đường Láng, Phường Láng', 'đường Định Công, Phường Định Công', 'đường Xã Đàn, Phường Kim Liên', 'đường Tam Trinh, Phường Hoàng Mai'])}, Hà Nội`,
      relation: child ? 'Con' : null,
    },
  });
}

(async () => {
  const schedules = await prisma.workSchedule.findMany({
    where: { date: today, staff: { active: true, doctorType: 'EXAM', account: { role: 'DOCTOR' } } },
    include: { staff: { include: { specialty: true } } },
    orderBy: [{ staffId: 'asc' }, { startTime: 'asc' }],
  });
  if (!schedules.length) {
    console.log('Hôm nay không có bác sĩ nào có lịch làm việc (Chủ nhật?). Thêm lịch ở trang Quản trị → Lịch làm việc.');
    return;
  }
  // Hồ sơ đang khám/chờ khám hôm nay, hoặc có tài khoản đăng nhập (của người dùng thật), không đưa vào.
  const busy = new Set((await prisma.visit.findMany({ where: { date: today }, select: { patientId: true } })).map((v) => v.patientId));
  let pool = (await prisma.patient.findMany({ where: { accountId: null } })).filter((p) => !busy.has(p.id));
  const isChild = (p) => !!p.dob && now.getFullYear() - p.dob.getUTCFullYear() < 16;

  const byDoctor = new Map();
  for (const s of schedules) {
    if (!byDoctor.has(s.staffId)) byDoctor.set(s.staffId, { staff: s.staff, slots: [] });
    for (let m = toMin(s.startTime); m + 15 <= toMin(s.endTime); m += 15) byDoctor.get(s.staffId).slots.push(m);
  }

  const lines = [];
  let created = 0;
  for (const { staff, slots } of byDoctor.values()) {
    const spec = staff.specialty?.name ?? '';
    const kids = spec === 'Nhi khoa';
    const taken = new Set((await prisma.appointment.findMany({ where: { doctorId: staff.id, date: today, status: { not: 'CANCELLED' } }, select: { slot: true } })).map((a) => a.slot));
    const free = shuffle(slots.filter((m) => !taken.has(`${pad(Math.floor(m / 60))}:${pad(m % 60)}`))).slice(0, PER_DOCTOR).sort((a, b) => a - b);
    for (const m of free) {
      const slot = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
      // Quy tắc 2: hồ sơ chưa có lịch ở chuyên khoa này hôm nay.
      let patient = null;
      for (const p of shuffle(pool.filter((p) => isChild(p) === kids))) {
        const dup = await prisma.appointment.findFirst({ where: { patientId: p.id, date: today, status: { not: 'CANCELLED' }, doctor: { specialtyId: staff.specialtyId } } });
        if (!dup) { patient = p; break; }
      }
      if (!patient) patient = await newPatient(kids);
      pool = pool.filter((p) => p.id !== patient.id);
      const past = m + 15 < nowMin;
      const cancelled = past ? Math.random() < 0.3 : Math.random() < 0.1;
      await prisma.appointment.create({
        data: {
          patientId: patient.id,
          doctorId: staff.id,
          date: today,
          slot,
          reason: pick(REASONS[spec] ?? ['Khám bệnh']),
          status: cancelled ? 'CANCELLED' : 'BOOKED',
          cancelReason: cancelled ? pick(CANCEL) : null,
          createdAt: new Date(now.getTime() - rand(1, 5) * 86400_000),
          remindedAt: new Date(), // không gửi email nhắc cho lịch demo
        },
      });
      created++;
      lines.push(`${slot}  ${staff.fullName.padEnd(16)} ${patient.code} ${patient.fullName}${cancelled ? '  (đã hủy)' : past ? '  (đến muộn)' : ''}`);
    }
  }
  lines.sort();
  console.log(lines.join('\n'));
  console.log(`\nĐã thêm ${created} lịch hẹn cho hôm nay ${pad(now.getDate())}/${pad(now.getMonth() + 1)}/${now.getFullYear()}.`);
})()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
