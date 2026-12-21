// Xuất toàn bộ dữ liệu hiện tại ra prisma/demo-data.json.gz để người khác clone về có dữ liệu y hệt.
// Dùng: npm run demo:export   (cần build server trước: npm run build)
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const bcrypt = require('bcryptjs');
const { PrismaClient } = require('@prisma/client');
const { loadEnvFile } = require('./load-env.cjs');

loadEnvFile();
if (!fs.existsSync(path.resolve(__dirname, '../dist/common/crypto.js'))) {
  console.error('Chưa build server. Chạy "npm run build" trong thư mục server trước.');
  process.exit(1);
}
const { decryptText } = require('../dist/common/crypto');

const p = new PrismaClient();
const OUT = path.resolve(__dirname, '../prisma/demo-data.json.gz');
const TABLES = ['Account', 'Specialty', 'Room', 'Staff', 'Patient', 'WorkSchedule', 'Service', 'Medicine', 'Batch', 'Appointment', 'Visit',
  'MedicalRecord', 'LabOrder', 'Prescription', 'PrescriptionItem', 'StockTxn', 'Invoice', 'InvoiceItem', 'PaymentTxn', 'AuditLog', 'EmailLog'];

const FAKE_NAMES = ['Lương Thu Trang', 'Cao Minh Tú', 'Đoàn Văn Hải', 'Hà Thị Ngọc', 'Tạ Quang Vinh', 'Kiều Minh Anh', 'Lưu Đức Thịnh', 'Âu Thị Hạnh'];
const swaps = [];
const scrub = (s) => {
  if (typeof s !== 'string') return s;
  for (const [a, b] of swaps) s = s.split(a).join(b);
  return s.replace(/[\w.+-]+@(gmail|yahoo|outlook|hotmail|icloud)\.[a-z.]+/gi, 'nguoidung@example.com');
};
const isReal = (email) => !/@(phongkham\.vn|example\.com)$/i.test(email);

(async () => {
  const hash = await bcrypt.hash('123456', 10);
  const realAccounts = (await p.account.findMany({ include: { patients: true } })).filter((a) => isReal(a.email));
  const realPatients = new Set();
  let k = 0;
  for (const a of realAccounts) {
    swaps.push([a.email, `nguoidung${a.id}@example.com`]);
    for (const pt of a.patients) {
      realPatients.add(pt.id);
      swaps.push([pt.fullName, FAKE_NAMES[k++ % FAKE_NAMES.length]]);
    }
  }
  swaps.sort((x, y) => y[0].length - x[0].length);
  const data = {};
  let decryptErrors = 0;
  for (const t of TABLES) {
    const model = t[0].toLowerCase() + t.slice(1);
    let rows = await p[model].findMany({ orderBy: { id: 'asc' } });
    rows = rows.map((r) => {
      for (const k2 of Object.keys(r)) r[k2] = scrub(r[k2]);
      if (t === 'Account') r.passwordHash = hash;
      if (t === 'Patient') {
        r.nationalId = decryptText(r.nationalId);
        if (r.nationalId === '[không giải mã được]') decryptErrors++;
        if (realPatients.has(r.id)) {
          r.phone = `09${String(10000000 + r.id * 7919).slice(-8)}`;
          r.nationalId = null;
        }
      }
      return r;
    });
    data[t] = rows;
  }
  if (decryptErrors > 0) {
    throw new Error(`Có ${decryptErrors} số định danh không giải mã được (DATA_KEY không khớp). Đã hủy xuất demo-data.json.gz để tránh hỏng dữ liệu.`);
  }
  const [{ latest }] = await p.$queryRawUnsafe("SELECT CONVERT(varchar(10), MAX([date]), 23) AS latest FROM Visit");
  const json = JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), dataDate: latest, tables: data });
  fs.writeFileSync(OUT, zlib.gzipSync(json, { level: 9 }));
  const left = json.match(/[\w.+-]+@(gmail|yahoo|outlook|hotmail|icloud)\.[a-z.]+/gi);
  console.log(`Đã xuất ${Object.values(data).reduce((s, r) => s + r.length, 0)} dòng (${(fs.statSync(OUT).size / 1024).toFixed(0)} KB) -> ${OUT}`);
  if (left) console.warn('CẢNH BÁO: còn email Gmail trong dữ liệu:', [...new Set(left)]);
  await p.$disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
