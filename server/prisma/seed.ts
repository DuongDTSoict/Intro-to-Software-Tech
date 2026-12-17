/* Dữ liệu mẫu cho phòng khám. Chạy: npm run db:reset (xóa sạch rồi tạo lại). Mật khẩu mọi tài khoản: 123456 */
import { PrismaClient } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { encryptText } from '../src/common/crypto';
import * as fs from 'fs';
import * as path from 'path';

// Nạp .env (cần DATA_KEY để mã hóa số định danh giống máy chủ).
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

const prisma = new PrismaClient();
const pad = (n: number) => String(n).padStart(2, '0');
const localToday = () => {
  const d = new Date();
  return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
};
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * 86400_000);

/** Ràng buộc không khai báo được trong schema.prisma. */
async function constraints() {
  await prisma.$executeRawUnsafe(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_Appointment_DoctorDateSlot')
      CREATE UNIQUE INDEX UQ_Appointment_DoctorDateSlot ON [Appointment]([doctorId], [date], [slot]) WHERE [status] <> 'CANCELLED';
  `);
  await prisma.$executeRawUnsafe(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_Visit_Appointment')
      CREATE UNIQUE INDEX UQ_Visit_Appointment ON [Visit]([appointmentId]) WHERE [appointmentId] IS NOT NULL;
  `);
}

async function main() {
  await constraints();
  if (await prisma.account.count()) {
    console.log('Đã có dữ liệu nền, bỏ qua. Dùng "npm run db:reset" để tạo lại từ đầu.');
  } else {
    await seedBase();
  }
  if (!(await prisma.appointment.count())) await seedAppointments();
  if ((await prisma.patient.count()) < 10) await seedMore();
  console.log('Xong. Mật khẩu mọi tài khoản: 123456');
}

async function seedBase() {
  const hash = await bcrypt.hash('123456', 10);
  const today = localToday();

  // Chuyên khoa và phòng
  const sp = {} as Record<string, number>;
  for (const [name, desc, clinical] of [
    ['Nội tổng quát', 'Khám và điều trị bệnh nội khoa người lớn', true],
    ['Nhi khoa', 'Khám cho trẻ dưới 16 tuổi', true],
    ['Tai Mũi Họng', 'Bệnh lý tai, mũi, họng', true],
    ['Da liễu', 'Bệnh da, tóc, móng', true],
    ['Xét nghiệm', 'Xét nghiệm máu, nước tiểu', false],
    ['Chẩn đoán hình ảnh', 'Siêu âm, X-quang', false],
  ] as const) {
    sp[name] = (await prisma.specialty.create({ data: { name, description: desc, isClinical: clinical } })).id;
  }
  const room = {} as Record<string, number>;
  for (const [code, type, s] of [
    ['P101', 'EXAM', 'Nội tổng quát'],
    ['P102', 'EXAM', 'Nội tổng quát'],
    ['P201', 'EXAM', 'Nhi khoa'],
    ['P202', 'EXAM', 'Tai Mũi Họng'],
    ['P203', 'EXAM', 'Da liễu'],
    ['XN01', 'LAB', 'Xét nghiệm'],
    ['SA01', 'LAB', 'Chẩn đoán hình ảnh'],
  ] as const) {
    room[code] = (await prisma.room.create({ data: { code, type, specialtyId: sp[s] } })).id;
  }

  // Nhân viên
  const staff = {} as Record<string, number>;
  const people: [string, string, string, string | null, string | null, string | null, string | null][] = [
    // key, email, họ tên, vai trò/loại, chuyên khoa, chức danh, phòng mặc định
    ['admin', 'admin@phongkham.vn', 'Trần Quản Trị', 'ADMIN', null, 'Quản trị viên', null],
    ['letan', 'letan@phongkham.vn', 'Lê Thị Lan', 'RECEPTIONIST', null, 'Lễ tân', null],
    ['duocsi', 'duocsi@phongkham.vn', 'Phạm Văn Dược', 'PHARMACIST', null, 'Dược sĩ', null],
    ['bs.an', 'bs.an@phongkham.vn', 'Nguyễn Văn An', 'EXAM', 'Nội tổng quát', 'BSCKI', 'P101'],
    ['bs.binh', 'bs.binh@phongkham.vn', 'Hoàng Thị Bình', 'EXAM', 'Nội tổng quát', 'ThS.BS', 'P102'],
    ['bs.chi', 'bs.chi@phongkham.vn', 'Đỗ Minh Chi', 'EXAM', 'Nhi khoa', 'BSCKII', 'P201'],
    ['bs.dung', 'bs.dung@phongkham.vn', 'Vũ Quốc Dũng', 'EXAM', 'Tai Mũi Họng', 'BSCKI', 'P202'],
    ['bs.em', 'bs.em@phongkham.vn', 'Bùi Thu Em', 'EXAM', 'Da liễu', 'BS', 'P203'],
    ['bs.xn', 'bs.xn@phongkham.vn', 'Ngô Thanh Xuân', 'LAB', 'Xét nghiệm', 'BS', 'XN01'],
    ['bs.sa', 'bs.sa@phongkham.vn', 'Lý Hải Sơn', 'LAB', 'Chẩn đoán hình ảnh', 'BS', 'SA01'],
  ];
  for (const [key, email, fullName, kind, spec, title] of people) {
    const isDoctor = kind === 'EXAM' || kind === 'LAB';
    const s = await prisma.staff.create({
      data: {
        fullName,
        title,
        doctorType: isDoctor ? kind : null,
        licenseNo: isDoctor ? `CCHN-${Math.floor(10000 + Math.random() * 89999)}` : null,
        specialty: spec ? { connect: { id: sp[spec] } } : undefined,
        account: { create: { email, role: isDoctor ? 'DOCTOR' : kind!, passwordHash: hash, phone: null } },
      },
    });
    staff[key] = s.id;
  }

  // Lịch làm việc: 10 ngày trước đến 21 ngày sau, thứ 2 - thứ 7, ca sáng và chiều. Hôm nay luôn có lịch.
  const doctorRooms = people.filter((p) => p[6]).map((p) => [staff[p[0]], room[p[6]!]] as const);
  const schedules = [];
  for (let i = -10; i <= 21; i++) {
    const d = addDays(today, i);
    if (d.getUTCDay() === 0 && i !== 0) continue;
    for (const [staffId, roomId] of doctorRooms) {
      schedules.push({ staffId, roomId, date: d, startTime: '07:30', endTime: '11:30' });
      schedules.push({ staffId, roomId, date: d, startTime: '13:30', endTime: '17:00' });
    }
  }
  await prisma.workSchedule.createMany({ data: schedules });

  // Dịch vụ và giá
  const svc = {} as Record<string, number>;
  for (const [name, type, price, spec, r] of [
    ['Khám Nội tổng quát', 'EXAM', 150000, 'Nội tổng quát', null],
    ['Khám Nhi', 'EXAM', 150000, 'Nhi khoa', null],
    ['Khám Tai Mũi Họng', 'EXAM', 180000, 'Tai Mũi Họng', null],
    ['Khám Da liễu', 'EXAM', 170000, 'Da liễu', null],
    ['Tổng phân tích tế bào máu', 'LAB', 90000, 'Xét nghiệm', 'XN01'],
    ['Đường huyết lúc đói', 'LAB', 40000, 'Xét nghiệm', 'XN01'],
    ['Bộ mỡ máu (Cholesterol, TG, HDL, LDL)', 'LAB', 160000, 'Xét nghiệm', 'XN01'],
    ['Tổng phân tích nước tiểu', 'LAB', 60000, 'Xét nghiệm', 'XN01'],
    ['Siêu âm ổ bụng tổng quát', 'IMAGING', 200000, 'Chẩn đoán hình ảnh', 'SA01'],
    ['X-quang ngực thẳng', 'IMAGING', 150000, 'Chẩn đoán hình ảnh', 'SA01'],
  ] as const) {
    svc[name] = (
      await prisma.service.create({
        data: { name, type, price, specialtyId: sp[spec], roomId: r ? room[r] : null, priceHistory: JSON.stringify([{ price, from: addDays(today, -60) }]) },
      })
    ).id;
  }

  // Thuốc và lô hàng
  const med = {} as Record<string, number>;
  const meds: [string, string, string, string, number, number, [string, number, number, number][]][] = [
    // tên, hoạt chất, hàm lượng, đơn vị, giá bán, tồn tối thiểu, lô: [số lô, hạn (ngày từ hôm nay), số lượng, giá nhập]
    ['Paracetamol', 'Paracetamol', '500mg', 'viên', 1000, 200, [['PA2401', 40, 150, 500], ['PA2502', 400, 800, 550]]],
    ['Hapacol', 'Paracetamol', '250mg', 'gói', 3000, 50, [['HA2503', 300, 200, 2000]]],
    ['Amoxicillin', 'Amoxicillin', '500mg', 'viên', 2000, 200, [['AM2501', 250, 600, 1200]]],
    ['Cetirizine', 'Cetirizine', '10mg', 'viên', 1500, 100, [['CE2502', 365, 400, 700]]],
    ['Loratadine', 'Loratadine', '10mg', 'viên', 1800, 100, [['LO2410', -5, 50, 800], ['LO2504', 500, 300, 900]]],
    ['Omeprazole', 'Omeprazole', '20mg', 'viên', 2500, 100, [['OM2503', 420, 500, 1400]]],
    ['Metformin', 'Metformin', '500mg', 'viên', 1200, 200, [['ME2505', 540, 1000, 600]]],
    ['Amlodipine', 'Amlodipine', '5mg', 'viên', 1500, 200, [['AL2502', 380, 120, 700]]],
    ['Vitamin C', 'Acid ascorbic', '500mg', 'viên', 800, 100, [['VC2506', 600, 900, 300]]],
    ['Siro ho Prospan', 'Cao lá thường xuân', '100ml', 'chai', 85000, 10, [['PR2501', 200, 30, 65000]]],
    ['Kem bôi Fucicort', 'Acid fusidic + Betamethason', '15g', 'tuýp', 95000, 10, [['FU2502', 330, 8, 72000]]],
  ];
  for (const [name, ing, strength, unit, price, minStock, lots] of meds) {
    const m = await prisma.medicine.create({ data: { name, activeIngredient: ing, strength, unit, price, minStock } });
    med[name] = m.id;
    for (const [lotNo, days, qty, importPrice] of lots) {
      const b = await prisma.batch.create({ data: { medicineId: m.id, lotNo, expiry: addDays(today, days), quantity: qty, importPrice, supplier: 'Công ty Dược phẩm Trung ương 2' } });
      await prisma.stockTxn.create({ data: { batchId: b.id, type: 'IMPORT', quantity: qty, staffId: staff['duocsi'], createdAt: addDays(today, -30) } });
    }
  }

  // Bệnh nhân
  const acc = await prisma.account.create({
    data: { email: 'benhnhan@phongkham.vn', phone: '0901234567', role: 'PATIENT', passwordHash: hash },
  });
  const patientRows = [
    { code: 'BN000001', fullName: 'Trần Thị Hoa', dob: new Date('1988-04-12'), gender: 'NU', phone: '0901234567', address: 'Số 12 đường Lê Thanh Nghị, Phường Bạch Mai, Hà Nội', allergies: 'Penicillin, Amoxicillin', medicalHistory: 'Viêm dạ dày (2022)', accountId: acc.id },
    { code: 'BN000002', fullName: 'Nguyễn Minh Khôi', dob: new Date('2019-09-03'), gender: 'NAM', phone: '0901234567', address: 'Số 12 đường Lê Thanh Nghị, Phường Bạch Mai, Hà Nội', relation: 'Con', accountId: acc.id },
    { code: 'BN000003', fullName: 'Lê Văn Tâm', dob: new Date('1965-01-20'), gender: 'NAM', phone: '0912000111', address: 'Số 45 đường Láng, Phường Láng, Hà Nội', medicalHistory: 'Tăng huyết áp, đái tháo đường type 2' },
    { code: 'BN000004', fullName: 'Phạm Ngọc Mai', dob: new Date('1995-07-08'), gender: 'NU', phone: '0933444555', address: 'Số 8 đường Xã Đàn, Phường Kim Liên, Hà Nội' },
    { code: 'BN000005', fullName: 'Đặng Quốc Huy', dob: new Date('1979-11-30'), gender: 'NAM', phone: '0977888999', address: '102 Phan Xích Long, Phú Nhuận' },
  ];
  const pt: number[] = [];
  for (const p of patientRows) pt.push((await prisma.patient.create({ data: p })).id);

  // Lịch sử: vài lượt khám đã hoàn tất trong 10 ngày qua (cho báo cáo và bệnh sử).
  const past: [number, string, number, string, string, string, [string, number, number, number][]][] = [
    [pt[2], 'bs.an', -9, 'I10', 'Tăng huyết áp vô căn', 'Đau đầu, chóng mặt buổi sáng', [['Amlodipine', 1, 1, 30]]],
    [pt[2], 'bs.an', -2, 'E11', 'Đái tháo đường type 2', 'Khát nhiều, tiểu nhiều', [['Metformin', 1, 2, 30]]],
    [pt[0], 'bs.binh', -6, 'K29.7', 'Viêm dạ dày', 'Đau thượng vị sau ăn', [['Omeprazole', 1, 1, 14]]],
    [pt[1], 'bs.chi', -5, 'J06.9', 'Viêm đường hô hấp trên cấp', 'Sốt 38.5, ho, sổ mũi', [['Hapacol', 1, 3, 3], ['Siro ho Prospan', 1, 1, 1]]],
    [pt[3], 'bs.em', -4, 'L20.9', 'Viêm da cơ địa', 'Ngứa, mẩn đỏ hai tay', [['Cetirizine', 1, 1, 10], ['Kem bôi Fucicort', 1, 1, 1]]],
    [pt[4], 'bs.dung', -3, 'J02.9', 'Viêm họng cấp', 'Đau họng, nuốt vướng', [['Paracetamol', 1, 3, 5], ['Vitamin C', 1, 2, 7]]],
    [pt[3], 'bs.an', -1, 'R51', 'Đau đầu', 'Đau đầu âm ỉ 3 ngày', [['Paracetamol', 1, 2, 3]]],
  ];
  const examSvc = { 'bs.an': 'Khám Nội tổng quát', 'bs.binh': 'Khám Nội tổng quát', 'bs.chi': 'Khám Nhi', 'bs.dung': 'Khám Tai Mũi Họng', 'bs.em': 'Khám Da liễu' } as Record<string, string>;
  let q = 1;
  for (const [patientId, doc, dayOffset, icd, diagnosis, symptoms, rx] of past) {
    const date = addDays(today, dayOffset);
    const arrived = new Date(date.getTime() + (1 + (q % 3)) * 3600_000); // khoảng 8-10 giờ sáng giờ VN
    const docRoom = room[people.find((p) => p[0] === doc)![6]!];
    const visit = await prisma.visit.create({
      data: { date, queueNo: q++, priority: 3, status: 'COMPLETED', arrivedAt: arrived, startedAt: arrived, endedAt: new Date(arrived.getTime() + 20 * 60000), patientId, doctorId: staff[doc], roomId: docRoom },
    });
    await prisma.medicalRecord.create({
      data: { visitId: visit.id, pulse: 78, temperature: 37, bloodPressure: icd === 'I10' ? '150/95' : '120/80', weight: 60, symptoms, icd10: icd, diagnosis, advice: 'Tái khám nếu không đỡ sau 5 ngày', locked: true },
    });
    const prescription = await prisma.prescription.create({ data: { visitId: visit.id, status: 'DISPENSED', createdAt: arrived } });
    const invItems: { kind: string; refId: number | null; name: string; quantity: number; unitPrice: number }[] = [];
    const ex = await prisma.service.findUniqueOrThrow({ where: { id: svc[examSvc[doc]] } });
    invItems.push({ kind: 'EXAM', refId: ex.id, name: ex.name, quantity: 1, unitPrice: ex.price });
    for (const [mName, dose, times, days] of rx) {
      const m = await prisma.medicine.findUniqueOrThrow({ where: { id: med[mName] } });
      const qty = m.unit === 'viên' || m.unit === 'gói' ? dose * times * days : 1;
      const item = await prisma.prescriptionItem.create({
        data: { prescriptionId: prescription.id, medicineId: m.id, dosePerTime: dose, timesPerDay: m.unit === 'viên' || m.unit === 'gói' ? times : 1, days, quantity: qty, clinicQuantity: qty, outsideQuantity: 0, usage: `Ngày ${times} lần, mỗi lần ${dose} ${m.unit}` },
      });
      invItems.push({ kind: 'MEDICINE', refId: item.id, name: `${m.name} ${m.strength}`, quantity: qty, unitPrice: m.price });
    }
    const total = invItems.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    const inv = await prisma.invoice.create({
      data: { visitId: visit.id, type: 'FINAL', total, status: 'PAID', createdAt: arrived, paidAt: new Date(arrived.getTime() + 30 * 60000), createdById: staff['letan'], items: { create: invItems } },
    });
    await prisma.paymentTxn.create({ data: { invoiceId: inv.id, type: 'PAY', method: 'CASH', txnRef: `CASH-${inv.id}-SEED`, amount: total, status: 'SUCCESS', responseCode: '00', createdAt: inv.paidAt! } });
  }

}

/** Lịch hẹn hôm nay và các ngày tới để thử tiếp nhận. Khung giờ được chọn từ giờ hiện tại, không trùng nhau. */
async function seedAppointments() {
  const today = localToday();
  const staffId = async (email: string) => (await prisma.account.findUniqueOrThrow({ where: { email }, include: { staff: true } })).staff!.id;
  const pid = async (code: string) => (await prisma.patient.findUniqueOrThrow({ where: { code } })).id;
  const now = new Date();
  const used = new Set<string>();
  const slotFrom = (doctor: string, offsetMin: number, date: Date): string | null => {
    let m = Math.ceil((now.getHours() * 60 + now.getMinutes() + offsetMin) / 15) * 15;
    for (;;) {
      if (m < 7 * 60 + 30) m = 7 * 60 + 30;
      if (m >= 11 * 60 + 30 && m < 13 * 60 + 30) m = 13 * 60 + 30;
      if (m > 17 * 60 - 15) return null;
      const key = `${doctor}|${date.toISOString()}|${m}`;
      if (!used.has(key)) {
        used.add(key);
        return `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
      }
      m += 15;
    }
  };
  const rows: [string, string, number, number | string, string][] = [
    // mã BN, bác sĩ, ngày (từ hôm nay), phút từ bây giờ hoặc giờ cố định, lý do
    ['BN000001', 'bs.an@phongkham.vn', 0, 30, 'Đau bụng, ợ chua'],
    ['BN000005', 'bs.an@phongkham.vn', 0, 30, 'Kiểm tra sức khỏe định kỳ'],
    ['BN000002', 'bs.chi@phongkham.vn', 0, 45, 'Ho, sổ mũi 2 ngày'],
    ['BN000004', 'bs.dung@phongkham.vn', 1, '08:00', 'Ù tai'],
    ['BN000001', 'bs.em@phongkham.vn', 2, '09:30', 'Nổi mẩn ngứa'],
  ];
  for (const [code, email, offset, when, reason] of rows) {
    let date = addDays(today, offset);
    if (date.getUTCDay() === 0 && offset !== 0) date = addDays(date, 1);
    let slot = typeof when === 'string' ? when : slotFrom(email, when, date);
    if (!slot) {
      // Hôm nay đã hết giờ làm việc: chuyển sang sáng mai.
      date = addDays(today, date.getUTCDay() === 6 ? 2 : 1);
      slot = slotFrom(email, -24 * 60, date);
    }
    if (!slot) continue;
    await prisma.appointment.create({ data: { patientId: await pid(code), doctorId: await staffId(email), date, slot, reason } });
  }
}

/* ---------------- Dữ liệu bổ sung: ~30 bệnh nhân, 45 ngày lịch sử khám, lịch hẹn 10 ngày tới ---------------- */
let rnd = 20261216;
const rand = () => ((rnd = (rnd * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = <T,>(a: readonly T[]): T => a[Math.floor(rand() * a.length)];
const between = (a: number, b: number) => a + Math.floor(rand() * (b - a + 1));

async function seedMore() {
  const today = localToday();
  const ho = ['Nguyễn', 'Trần', 'Lê', 'Phạm', 'Hoàng', 'Huỳnh', 'Phan', 'Vũ', 'Võ', 'Đặng', 'Bùi', 'Đỗ', 'Hồ', 'Ngô', 'Dương', 'Lý'];
  const demNam = ['Văn', 'Minh', 'Quốc', 'Đức', 'Hữu', 'Thanh', 'Gia', 'Hoàng'];
  const demNu = ['Thị', 'Ngọc', 'Thu', 'Thanh', 'Bảo', 'Khánh', 'Mỹ', 'Phương'];
  const tenNam = ['Anh', 'Bảo', 'Cường', 'Dũng', 'Hải', 'Hiếu', 'Khang', 'Long', 'Nam', 'Phúc', 'Quân', 'Sơn', 'Thắng', 'Trung', 'Tuấn', 'Vinh'];
  const tenNu = ['An', 'Chi', 'Diệp', 'Giang', 'Hà', 'Hạnh', 'Lan', 'Linh', 'My', 'Nhung', 'Oanh', 'Quỳnh', 'Thảo', 'Trang', 'Vy', 'Yến'];
  const streets = ['đường Giải Phóng, Phường Bạch Mai', 'Phố Huế, Phường Hai Bà Trưng', 'đường Minh Khai, Phường Vĩnh Tuy', 'đường Trường Chinh, Phường Kim Liên', 'đường Kim Mã, Phường Giảng Võ', 'đường Nguyễn Trãi, Phường Thanh Xuân', 'đường Cầu Giấy, Phường Cầu Giấy', 'đường Trương Định, Phường Tương Mai', 'đường Hoàng Quốc Việt, Phường Nghĩa Đô', 'đường Tôn Đức Thắng, Phường Văn Miếu - Quốc Tử Giám'];
  const histories = [null, null, null, 'Tăng huyết áp', 'Hen phế quản', 'Viêm mũi dị ứng', 'Đái tháo đường type 2', 'Rối loạn mỡ máu', 'Viêm dạ dày'];
  const allergies = [null, null, null, null, null, 'Penicillin', 'Aspirin', 'Hải sản', 'Sulfamid'];

  const last = await prisma.patient.findFirst({ orderBy: { code: 'desc' } });
  let n = last ? Number(last.code.slice(2)) : 0;
  const patients: { id: number; child: boolean; demo?: boolean }[] = (await prisma.patient.findMany({ select: { id: true, dob: true, accountId: true } })).map((p) => ({ id: p.id, child: !!p.dob && p.dob.getUTCFullYear() > 2010, demo: !!p.accountId }));
  for (let i = 0; i < 30; i++) {
    const nam = rand() < 0.5;
    const child = i % 6 === 0;
    const year = child ? between(2012, 2023) : between(1950, 2004);
    const dob = new Date(Date.UTC(year, between(0, 11), between(1, 28)));
    const fullName = `${pick(ho)} ${pick(nam ? demNam : demNu)} ${pick(nam ? tenNam : tenNu)}`;
    const phone = `09${between(10000000, 99999999)}`;
    const nationalId = child ? null : `0${between(1, 96).toString().padStart(2, '0')}${nam ? (year < 2000 ? 0 : 2) : year < 2000 ? 1 : 3}${String(year).slice(2)}${between(100000, 999999)}`;
    const p = await prisma.patient.create({
      data: {
        code: `BN${String(++n).padStart(6, '0')}`,
        fullName,
        dob,
        gender: nam ? 'NAM' : 'NU',
        phone,
        nationalId: encryptText(nationalId),
        address: `Số ${between(1, 300)} ${pick(streets)}, Hà Nội`,
        medicalHistory: child ? null : pick(histories),
        allergies: pick(allergies),
        relation: child ? 'Con' : null,
      },
    });
    patients.push({ id: p.id, child });
  }

  // Bác sĩ, phòng, dịch vụ, thuốc lấy từ dữ liệu nền.
  const acc = async (email: string) => (await prisma.account.findUniqueOrThrow({ where: { email }, include: { staff: true } })).staff!;
  const letan = await acc('letan@phongkham.vn');
  const duocsi = await acc('duocsi@phongkham.vn');
  const xn = await acc('bs.xn@phongkham.vn');
  const sa = await acc('bs.sa@phongkham.vn');
  const roomOf = async (staffId: number) => (await prisma.workSchedule.findFirstOrThrow({ where: { staffId } })).roomId;
  const svc = async (name: string) => prisma.service.findFirstOrThrow({ where: { name } });
  const medicine = async (name: string) => prisma.medicine.findFirstOrThrow({ where: { name } });

  type Dx = { icd: string; dx: string; sym: string; rx: [string, number, number, number][]; labs?: string[]; bp?: string };
  const plans: Record<string, { exam: string; adult: boolean | null; dx: Dx[] }> = {
    'bs.an@phongkham.vn': {
      exam: 'Khám Nội tổng quát', adult: true, dx: [
        { icd: 'I10', dx: 'Tăng huyết áp vô căn', sym: 'Nhức đầu, chóng mặt', rx: [['Amlodipine', 1, 1, 30]], labs: ['Bộ mỡ máu (Cholesterol, TG, HDL, LDL)'], bp: '155/95' },
        { icd: 'E11', dx: 'Đái tháo đường type 2', sym: 'Khát nước, tiểu đêm', rx: [['Metformin', 1, 2, 30]], labs: ['Đường huyết lúc đói'] },
        { icd: 'E78.5', dx: 'Rối loạn lipid máu', sym: 'Khám định kỳ, mỡ máu cao', rx: [['Vitamin C', 1, 1, 14]], labs: ['Bộ mỡ máu (Cholesterol, TG, HDL, LDL)'] },
        { icd: 'R51', dx: 'Đau đầu', sym: 'Đau đầu âm ỉ', rx: [['Paracetamol', 1, 2, 3]] },
      ] },
    'bs.binh@phongkham.vn': {
      exam: 'Khám Nội tổng quát', adult: true, dx: [
        { icd: 'K29.7', dx: 'Viêm dạ dày', sym: 'Đau thượng vị, ợ hơi', rx: [['Omeprazole', 1, 1, 14]], labs: ['Siêu âm ổ bụng tổng quát'] },
        { icd: 'K21.9', dx: 'Trào ngược dạ dày thực quản', sym: 'Ợ chua, nóng rát sau xương ức', rx: [['Omeprazole', 1, 2, 14]] },
        { icd: 'N39.0', dx: 'Nhiễm trùng đường tiết niệu', sym: 'Tiểu buốt, tiểu rắt', rx: [['Paracetamol', 1, 2, 3]], labs: ['Tổng phân tích nước tiểu'] },
        { icd: 'J20.9', dx: 'Viêm phế quản cấp', sym: 'Ho có đờm, sốt nhẹ', rx: [['Paracetamol', 1, 3, 3], ['Siro ho Prospan', 1, 1, 1]], labs: ['X-quang ngực thẳng'] },
      ] },
    'bs.chi@phongkham.vn': {
      exam: 'Khám Nhi', adult: false, dx: [
        { icd: 'J06.9', dx: 'Viêm đường hô hấp trên cấp', sym: 'Sốt, ho, sổ mũi', rx: [['Hapacol', 1, 3, 3], ['Siro ho Prospan', 1, 1, 1]] },
        { icd: 'A09', dx: 'Tiêu chảy cấp', sym: 'Đi ngoài phân lỏng 4 lần/ngày', rx: [['Hapacol', 1, 2, 2]], labs: ['Tổng phân tích tế bào máu'] },
        { icd: 'J03.9', dx: 'Viêm amidan cấp', sym: 'Sốt cao, đau họng', rx: [['Hapacol', 1, 3, 3], ['Vitamin C', 1, 1, 7]] },
      ] },
    'bs.dung@phongkham.vn': {
      exam: 'Khám Tai Mũi Họng', adult: null, dx: [
        { icd: 'J02.9', dx: 'Viêm họng cấp', sym: 'Đau họng, nuốt vướng', rx: [['Paracetamol', 1, 3, 5], ['Vitamin C', 1, 2, 7]] },
        { icd: 'J30.4', dx: 'Viêm mũi dị ứng', sym: 'Hắt hơi, ngạt mũi buổi sáng', rx: [['Cetirizine', 1, 1, 14]] },
        { icd: 'H66.9', dx: 'Viêm tai giữa', sym: 'Đau tai, nghe kém', rx: [['Paracetamol', 1, 2, 5]] },
        { icd: 'J32.9', dx: 'Viêm xoang mạn', sym: 'Chảy mũi đặc, đau vùng má', rx: [['Loratadine', 1, 1, 14]] },
      ] },
    'bs.em@phongkham.vn': {
      exam: 'Khám Da liễu', adult: null, dx: [
        { icd: 'L20.9', dx: 'Viêm da cơ địa', sym: 'Ngứa, khô da', rx: [['Cetirizine', 1, 1, 10], ['Kem bôi Fucicort', 1, 1, 1]] },
        { icd: 'L50.9', dx: 'Mày đay', sym: 'Nổi sẩn phù toàn thân', rx: [['Loratadine', 1, 1, 7]] },
        { icd: 'L70.0', dx: 'Mụn trứng cá thông thường', sym: 'Mụn viêm vùng mặt', rx: [['Vitamin C', 1, 1, 30]] },
      ] },
  };
  const doctors = await Promise.all(Object.keys(plans).map(async (email) => ({ email, staff: await acc(email), room: 0, plan: plans[email] })));
  for (const d of doctors) d.room = await roomOf(d.staff.id);
  const labRoom = { XN: await roomOf(xn.id), SA: await roomOf(sa.id) };

  // Lịch làm việc 45 ngày trước (dữ liệu nền chỉ có từ 10 ngày trước).
  const sched: { staffId: number; roomId: number; date: Date; startTime: string; endTime: string }[] = [];
  for (let i = -45; i <= -11; i++) {
    const date = addDays(today, i);
    if (date.getUTCDay() === 0) continue;
    for (const [sid, rid] of [...doctors.map((d) => [d.staff.id, d.room]), [xn.id, labRoom.XN], [sa.id, labRoom.SA]]) {
      sched.push({ staffId: sid, roomId: rid, date, startTime: '07:30', endTime: '11:30' });
      sched.push({ staffId: sid, roomId: rid, date, startTime: '13:30', endTime: '17:00' });
    }
  }
  await prisma.workSchedule.createMany({ data: sched });

  // Phát thuốc theo FEFO trên lô thật để tồn kho khớp với lịch sử.
  const dispense = async (medicineId: number, qty: number, refId: number, at: Date) => {
    const lots = await prisma.batch.findMany({ where: { medicineId, quantity: { gt: 0 }, expiry: { gt: at } }, orderBy: { expiry: 'asc' } });
    if (lots.reduce((s, l) => s + l.quantity, 0) < qty + 30) return false; // giữ lại tồn cho phần demo
    let left = qty;
    for (const l of lots) {
      if (!left) break;
      const take = Math.min(left, l.quantity);
      await prisma.batch.update({ where: { id: l.id }, data: { quantity: { decrement: take } } });
      await prisma.stockTxn.create({ data: { batchId: l.id, type: 'DISPENSE', quantity: -take, refId, staffId: duocsi.id, createdAt: at } });
      left -= take;
    }
    return true;
  };

  const labResult: Record<string, [string, string]> = {
    'Tổng phân tích tế bào máu': ['WBC 8.2 G/L; RBC 4.6 T/L; HGB 135 g/L; PLT 260 G/L', 'Trong giới hạn bình thường'],
    'Đường huyết lúc đói': ['Glucose 7.8 mmol/L', 'Tăng đường huyết lúc đói'],
    'Bộ mỡ máu (Cholesterol, TG, HDL, LDL)': ['Cholesterol 6.4; TG 2.6; HDL 0.9; LDL 4.1 mmol/L', 'Rối loạn lipid máu'],
    'Tổng phân tích nước tiểu': ['LEU (+); NIT (+); BLD (-)', 'Hình ảnh nhiễm trùng tiểu'],
    'Siêu âm ổ bụng tổng quát': ['Gan, mật, tụy, lách, thận không thấy bất thường', 'Siêu âm ổ bụng bình thường'],
    'X-quang ngực thẳng': ['Tăng đậm rốn phổi hai bên', 'Hình ảnh viêm phế quản'],
  };

  let visits = 0;
  for (let i = -45; i <= -1; i++) {
    const date = addDays(today, i);
    if (date.getUTCDay() === 0) continue;
    const existing = await prisma.visit.count({ where: { date } });
    let q = existing + 1;
    const count = between(3, 6);
    for (let k = 0; k < count; k++) {
      const doc = pick(doctors);
      const pool = patients.filter((p) => (doc.plan.adult === null ? true : doc.plan.adult ? !p.child : p.child));
      const patientId = pick(pool).id;
      const plan = pick(doc.plan.dx);
      const morning = rand() < 0.65;
      const startMin = morning ? between(30, 210) : between(390, 570); // phút sau 7:00
      const slotMin = 7 * 60 + Math.floor(startMin / 15) * 15;
      const slot = `${pad(Math.floor(slotMin / 60))}:${pad(slotMin % 60)}`;
      const arrived = new Date(date.getTime() + (slotMin - 7 * 60 - 5) * 60000); // giờ VN = UTC+7
      const booked = rand() < 0.55;
      let appointmentId: number | null = null;
      if (booked) {
        const clash = await prisma.appointment.findFirst({ where: { doctorId: doc.staff.id, date, slot, status: { not: 'CANCELLED' } } });
        if (!clash) {
          appointmentId = (await prisma.appointment.create({ data: { patientId, doctorId: doc.staff.id, date, slot, reason: plan.sym, status: 'CHECKED_IN', createdAt: addDays(date, -between(1, 5)) } })).id;
        }
      }
      const visit = await prisma.visit.create({
        data: {
          date, queueNo: q++, priority: appointmentId ? 2 : 3, status: 'COMPLETED', arrivedAt: arrived,
          startedAt: new Date(arrived.getTime() + between(5, 25) * 60000), endedAt: new Date(arrived.getTime() + between(30, 70) * 60000),
          patientId, doctorId: doc.staff.id, roomId: doc.room, appointmentId,
        },
      });
      visits++;
      await prisma.medicalRecord.create({
        data: {
          visitId: visit.id, pulse: between(68, 96), temperature: plan.icd.startsWith('J') ? 37.5 + between(0, 10) / 10 : 36.5 + between(0, 5) / 10,
          bloodPressure: plan.bp ?? `${between(105, 130)}/${between(65, 85)}`, weight: doc.plan.adult === false ? between(12, 40) : between(45, 80),
          symptoms: plan.sym, icd10: plan.icd, diagnosis: plan.dx, advice: 'Uống thuốc đúng giờ, tái khám khi có dấu hiệu bất thường', locked: true,
        },
      });

      // Cận lâm sàng (khoảng 40% số lượt có chỉ định): hóa đơn riêng, thu trước khi làm.
      if (plan.labs && rand() < 0.4) {
        const items: { kind: string; refId: number; name: string; quantity: number; unitPrice: number }[] = [];
        for (const name of plan.labs) {
          const s = await svc(name);
          const onSa = s.type === 'IMAGING';
          const lo = await prisma.labOrder.create({
            data: {
              visitId: visit.id, serviceId: s.id, roomId: onSa ? labRoom.SA : labRoom.XN, performedById: onSa ? sa.id : xn.id, status: 'DONE',
              resultValues: labResult[name][0], conclusion: labResult[name][1], resultAt: new Date(arrived.getTime() + 50 * 60000), createdAt: new Date(arrived.getTime() + 20 * 60000),
            },
          });
          items.push({ kind: 'LAB', refId: lo.id, name: s.name, quantity: 1, unitPrice: s.price });
        }
        const total = items.reduce((t, x) => t + x.unitPrice, 0);
        const paidAt = new Date(arrived.getTime() + 25 * 60000);
        const inv = await prisma.invoice.create({ data: { visitId: visit.id, type: 'LAB', total, status: 'PAID', createdAt: paidAt, paidAt, createdById: letan.id, items: { create: items } } });
        const vnpay = rand() < 0.35;
        await prisma.paymentTxn.create({
          data: { invoiceId: inv.id, type: 'PAY', method: vnpay ? 'VNPAY' : 'CASH', txnRef: `${vnpay ? 'VNP' : 'CASH'}-${inv.id}-SEED`, amount: total, status: 'SUCCESS', responseCode: '00', createdAt: paidAt, bankCode: vnpay ? 'NCB' : null },
        });
      }

      // Đơn thuốc và hóa đơn cuối.
      const ex = await svc(doc.plan.exam);
      const invItems: { kind: string; refId: number | null; name: string; quantity: number; unitPrice: number }[] = [{ kind: 'EXAM', refId: ex.id, name: ex.name, quantity: 1, unitPrice: ex.price }];
      const buys = rand() < 0.85;
      const rx = await prisma.prescription.create({ data: { visitId: visit.id, status: buys ? 'DISPENSED' : 'NOT_PURCHASED', createdAt: arrived } });
      const paidAt = new Date(arrived.getTime() + between(60, 90) * 60000);
      for (const [mName, dose, times, days] of plan.rx) {
        const m = await medicine(mName);
        const countable = m.unit === 'viên' || m.unit === 'gói';
        const qty = countable ? dose * times * days : 1;
        const item = await prisma.prescriptionItem.create({
          data: { prescriptionId: rx.id, medicineId: m.id, dosePerTime: dose, timesPerDay: countable ? times : 1, days, quantity: qty, clinicQuantity: qty, outsideQuantity: 0, purchased: buys, usage: `Ngày ${times} lần, mỗi lần ${dose} ${m.unit}, sau ăn` },
        });
        if (buys && (await dispense(m.id, qty, rx.id, paidAt))) invItems.push({ kind: 'MEDICINE', refId: item.id, name: `${m.name} ${m.strength}`, quantity: qty, unitPrice: m.price });
        else if (buys) await prisma.prescriptionItem.update({ where: { id: item.id }, data: { clinicQuantity: 0, outsideQuantity: qty, purchased: false } });
      }
      const total = invItems.reduce((t, x) => t + x.quantity * x.unitPrice, 0);
      const discount = rand() < 0.1 ? 20000 : 0;
      const inv = await prisma.invoice.create({ data: { visitId: visit.id, type: 'FINAL', total, discount, status: 'PAID', createdAt: paidAt, paidAt, createdById: letan.id, items: { create: invItems } } });
      const vnpay = rand() < 0.3;
      await prisma.paymentTxn.create({
        data: { invoiceId: inv.id, type: 'PAY', method: vnpay ? 'VNPAY' : 'CASH', txnRef: `${vnpay ? 'VNP' : 'CASH'}-${inv.id}-SEED`, amount: total - discount, status: 'SUCCESS', responseCode: '00', createdAt: paidAt, bankCode: vnpay ? pick(['NCB', 'VCB', 'TCB']) : null },
      });
    }
    // Một vài lịch hẹn bị hủy hoặc vắng mặt trong quá khứ.
    if (rand() < 0.5) {
      const doc = pick(doctors);
      const slot = pick(['16:00', '16:15', '16:30', '16:45']);
      if (!(await prisma.appointment.findFirst({ where: { doctorId: doc.staff.id, date, slot, status: { not: 'CANCELLED' } } }))) {
        const noShow = rand() < 0.5;
        await prisma.appointment.create({ data: { patientId: pick(patients).id, doctorId: doc.staff.id, date, slot, reason: 'Khám bệnh', status: noShow ? 'NO_SHOW' : 'CANCELLED', cancelReason: noShow ? null : 'Bận việc đột xuất', createdAt: addDays(date, -2) } });
      }
    }
  }

  // Lịch hẹn 10 ngày tới (bắt đầu từ ngày mai), mỗi ngày 4-8 lịch.
  let appts = 0;
  for (let i = 1; i <= 10; i++) {
    const date = addDays(today, i);
    if (date.getUTCDay() === 0) continue;
    const c = between(4, 8);
    for (let k = 0; k < c; k++) {
      const doc = pick(doctors);
      // Không gán lịch ngẫu nhiên cho bệnh nhân có tài khoản demo: lịch của họ đã soạn sẵn ở seedAppointments.
      const pool = patients.filter((p) => !p.demo && (doc.plan.adult === null ? true : doc.plan.adult ? !p.child : p.child));
      const m = pick([...Array(16).keys()].map((x) => 7 * 60 + 30 + x * 15).concat([...Array(14).keys()].map((x) => 13 * 60 + 30 + x * 15)));
      const slot = `${pad(Math.floor(m / 60))}:${pad(m % 60)}`;
      const patientId = pick(pool).id;
      if (await prisma.appointment.findFirst({ where: { doctorId: doc.staff.id, date, slot, status: { not: 'CANCELLED' } } })) continue;
      // Quy tắc 2: một bệnh nhân một lịch mỗi chuyên khoa mỗi ngày.
      if (await prisma.appointment.findFirst({ where: { patientId, date, status: 'BOOKED', doctor: { specialtyId: doc.staff.specialtyId } } })) continue;
      await prisma.appointment.create({ data: { patientId, doctorId: doc.staff.id, date, slot, reason: pick(doc.plan.dx).sym } });
      appts++;
    }
  }
  console.log(`Bổ sung: 30 bệnh nhân, ${visits} lượt khám cũ, ${appts} lịch hẹn sắp tới.`);
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
