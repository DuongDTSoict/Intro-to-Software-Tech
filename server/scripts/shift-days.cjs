// Dời toàn bộ dữ liệu demo theo ngày, để ngày có dữ liệu mới nhất trở thành ngày chỉ định.
// Dùng: npm run demo:shift -- 2026-12-30   (bỏ trống = hôm nay). Cần build server trước (npm run build).
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { loadEnvFile } = require('./load-env.cjs');

loadEnvFile();
if (!fs.existsSync(path.resolve(__dirname, '../dist/common/demo-dates.js'))) {
  console.error('Chưa build server. Chạy "npm run build" trong thư mục server trước.');
  process.exit(1);
}
const { shiftDataTo } = require('../dist/common/demo-dates');
const { dateOnly, todayStr } = require('../dist/common/util');

(async () => {
  const prisma = new PrismaClient();
  try {
    const target = process.argv[2] || todayStr();
    dateOnly(target);
    const r = await shiftDataTo(prisma, target);
    if (!r.from) console.log('Chưa có lượt khám nào.');
    else if (!r.days) console.log(`Dữ liệu đã ở ngày ${target}, không cần dời.`);
    else console.log(`Đã dời dữ liệu ${r.days > 0 ? '+' : ''}${r.days} ngày: ${r.from} -> ${target}`);
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
