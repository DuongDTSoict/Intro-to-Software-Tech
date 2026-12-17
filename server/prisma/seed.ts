/*
 * Dữ liệu mẫu của phòng khám Tai Mũi Họng Việt Tâm. Chạy: npm run db:seed (start.bat tự chạy).
 * Nạp nguyên bộ dữ liệu demo trong prisma/demo-data.json.gz (xuất bằng npm run demo:export), dời ngày lên hôm nay
 * rồi chụp bản demo để máy chủ tự khôi phục mỗi ngày. Chỉ nạp khi cơ sở dữ liệu còn trống.
 * Mật khẩu mọi tài khoản: 123456
 */
import { Prisma, PrismaClient } from '@prisma/client';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

// Nạp .env trước khi dùng khóa mã hóa (DATA_KEY) và DATABASE_URL.
const envFile = path.resolve(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*"?(.*?)"?\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2];
  }
}

// eslint-disable-next-line @typescript-eslint/no-var-requires
const { encryptText, decryptText } = require('../src/common/crypto');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { shiftDataTo, takeSnapshot, snapshotState } = require('../src/common/demo-dates');
// eslint-disable-next-line @typescript-eslint/no-var-requires
const { todayStr } = require('../src/common/util');

const prisma = new PrismaClient();
const DATA_FILE = path.resolve(__dirname, 'demo-data.json.gz');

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

/**
 * Thuốc đa liều trong bộ dữ liệu demo: bác sĩ kê theo nhát xịt / ml / giọt, số lượng bán quy ra lọ, chai.
 * Chỉ điền một lần khi cột còn trống hết (cơ sở dữ liệu cũ vừa thêm cột), để không ghi đè chỉnh sửa của quản trị.
 */
const MULTI_DOSE: Record<string, [doseUnit: string, dosesPerUnit: number]> = {
  'Xịt mũi Mometason': ['nhát xịt', 120],
  'Siro ho Prospan': ['ml', 100],
  'Thuốc nhỏ tai Otipax': ['giọt', 300],
  'Nước muối sinh lý': ['ml', 10],
};

async function fillMultiDose(): Promise<number> {
  if (await prisma.medicine.count({ where: { doseUnit: { not: null } } })) return 0;
  let n = 0;
  for (const [name, [doseUnit, dosesPerUnit]] of Object.entries(MULTI_DOSE)) {
    n += (await prisma.medicine.updateMany({ where: { name }, data: { doseUnit, dosesPerUnit } })).count;
  }
  if (n) console.log(`Đã điền đơn vị liều cho ${n} thuốc đa liều (lọ xịt, siro, thuốc nhỏ).`);
  return n;
}

async function importDemo() {
  const dump = JSON.parse(zlib.gunzipSync(fs.readFileSync(DATA_FILE)).toString('utf8')) as {
    dataDate: string;
    tables: Record<string, Record<string, unknown>[]>;
  };
  const dateFields = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m.fields.filter((f) => f.type === 'DateTime').map((f) => f.name)]));
  const tables = Object.keys(dump.tables);

  await prisma.$transaction(
    async (tx) => {
      for (const t of tables) await tx.$executeRawUnsafe(`ALTER TABLE [${t}] NOCHECK CONSTRAINT ALL`);
      for (const t of tables) {
        const rows = dump.tables[t];
        if (!rows.length) continue;
        const df = dateFields.get(t) ?? [];
        for (const r of rows) {
          for (const f of df) if (r[f]) r[f] = new Date(r[f] as string);
          if (t === 'Patient') r.nationalId = encryptText(r.nationalId as string | null);
        }
        // Giữ nguyên id gốc để các khóa ngoại khớp nhau: chèn bằng SQL với IDENTITY_INSERT (Prisma không cho ghi id trên SQL Server).
        const cols = Object.keys(rows[0]);
        const per = Math.max(1, Math.floor(2000 / cols.length));
        const colList = cols.map((c) => `[${c}]`).join(', ');
        for (let i = 0; i < rows.length; i += per) {
          const chunk = rows.slice(i, i + per);
          const values: unknown[] = [];
          const tuples = chunk.map((r) => `(${cols.map((c) => (r[c] == null ? 'NULL' : (values.push(r[c]), `@P${values.length}`))).join(', ')})`);
          await tx.$executeRawUnsafe(`SET IDENTITY_INSERT [${t}] ON; INSERT INTO [${t}] (${colList}) VALUES ${tuples.join(', ')}; SET IDENTITY_INSERT [${t}] OFF;`, ...values);
        }
        console.log(`  ${t}: ${rows.length}`);
      }
      for (const t of tables) await tx.$executeRawUnsafe(`ALTER TABLE [${t}] WITH CHECK CHECK CONSTRAINT ALL`);
    },
    { timeout: 15 * 60_000, maxWait: 60_000 },
  );

  await fillMultiDose();

  const today = todayStr();
  const r = await shiftDataTo(prisma, today);
  console.log(`Đã nạp dữ liệu demo (ngày gốc ${dump.dataDate}), dời ${r.days} ngày lên ${today}.`);
  try {
    await takeSnapshot(prisma);
    console.log('Đã chụp bản demo: mỗi ngày mới máy chủ tự khôi phục lại đúng bộ dữ liệu này.');
  } catch (e) {
    console.warn(`Không chụp được bản demo (${(e as Error).message.split('\n')[0]}).`);
    console.warn('Dữ liệu vẫn dùng bình thường; máy chủ sẽ chỉ tự dời ngày. Có thể thử lại bằng: npm run demo:snapshot');
  }
}

/**
 * Số định danh được mã hóa bằng DATA_KEY. Nếu .env bị tạo lại (khóa mới) sau khi đã nạp dữ liệu, số cũ không giải mã được nữa:
 * mã hóa lại từ bộ dữ liệu demo bằng khóa hiện tại, rồi chụp lại bản demo để lần khôi phục sau không mang lỗi cũ về.
 */
async function repairNationalIds() {
  const enc = await prisma.patient.findMany({ where: { nationalId: { startsWith: 'enc:v1:' } }, select: { id: true, nationalId: true } });
  const broken = enc.filter((p) => decryptText(p.nationalId) === '[không giải mã được]');
  if (!broken.length || !fs.existsSync(DATA_FILE)) return;
  const dump = JSON.parse(zlib.gunzipSync(fs.readFileSync(DATA_FILE)).toString('utf8'));
  const plain = new Map<number, string>((dump.tables.Patient as { id: number; nationalId: string | null }[]).filter((p) => p.nationalId).map((p) => [p.id, p.nationalId!]));
  let fixed = 0;
  for (const p of broken) {
    const v = plain.get(p.id);
    await prisma.patient.update({ where: { id: p.id }, data: { nationalId: v ? encryptText(v) : null } });
    if (v) fixed++;
  }
  console.log(`DATA_KEY trong .env khác khóa lúc nạp dữ liệu: đã mã hóa lại ${fixed} số định danh bằng khóa hiện tại` +
    (broken.length > fixed ? `, ${broken.length - fixed} hồ sơ tạo sau không khôi phục được nên đã để trống.` : '.'));
  if (snapshotState()) await takeSnapshot(prisma).catch(() => undefined);
}

async function main() {
  await constraints();
  if (await prisma.account.count()) {
    await repairNationalIds();
    // Bản chụp demo cũ chưa có cột mới: chụp lại để lần khôi phục hằng ngày không làm mất cột.
    if ((await fillMultiDose()) && snapshotState()) await takeSnapshot(prisma).catch(() => undefined);
    console.log('Đã có dữ liệu, bỏ qua. Dùng "npm run db:reset" để xóa sạch và nạp lại dữ liệu demo.');
    return;
  }
  if (!fs.existsSync(DATA_FILE)) throw new Error(`Không thấy ${DATA_FILE}`);
  console.log('Đang nạp dữ liệu demo...');
  await importDemo();
  console.log('Xong. Mật khẩu mọi tài khoản: 123456');
}

main()
  .catch((e) => {
    console.error(e);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
