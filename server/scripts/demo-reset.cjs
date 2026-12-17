// Khôi phục ngay bản chụp dữ liệu demo rồi dời ngày lên hôm nay (hoặc ngày chỉ định).
// Dùng: npm run demo:reset   hoặc   npm run demo:reset -- 2026-12-30
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { restoreSnapshot } = require('../dist/common/demo-dates');
const prisma = new PrismaClient();
const target = process.argv[2] || new Date().toLocaleDateString('sv-SE');
restoreSnapshot(prisma, target)
  .then((r) => console.log(`Đã khôi phục dữ liệu demo, dời ${r.days} ngày lên ${target}.`))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
