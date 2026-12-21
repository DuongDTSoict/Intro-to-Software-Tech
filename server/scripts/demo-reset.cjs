// Khôi phục ngay bản chụp dữ liệu demo rồi dời ngày lên hôm nay (hoặc ngày chỉ định).
// Dùng: npm run demo:reset   hoặc   npm run demo:reset -- 2026-12-30
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { loadEnvFile } = require('./load-env.cjs');

loadEnvFile();
if (!fs.existsSync(path.resolve(__dirname, '../dist/common/demo-dates.js'))) {
  console.error('Chưa build server. Chạy "npm run build" trong thư mục server trước.');
  process.exit(1);
}
const { restoreSnapshot } = require('../dist/common/demo-dates');
const { dateOnly, todayStr } = require('../dist/common/util');

const prisma = new PrismaClient();
const target = process.argv[2] || todayStr();
try {
  dateOnly(target);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
restoreSnapshot(prisma, target)
  .then((r) => console.log(`Đã khôi phục dữ liệu demo, dời ${r.days} ngày lên ${target}.`))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
