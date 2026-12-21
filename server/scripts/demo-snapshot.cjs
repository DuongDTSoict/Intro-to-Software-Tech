// Chụp dữ liệu hiện tại làm bản chuẩn cho demo. Dùng: npm run demo:snapshot  (cần build server trước)
const fs = require('fs');
const path = require('path');
const { PrismaClient } = require('@prisma/client');
const { loadEnvFile } = require('./load-env.cjs');

loadEnvFile();
if (!fs.existsSync(path.resolve(__dirname, '../dist/common/demo-dates.js'))) {
  console.error('Chưa build server. Chạy "npm run build" trong thư mục server trước.');
  process.exit(1);
}
const { takeSnapshot } = require('../dist/common/demo-dates');
const prisma = new PrismaClient();
takeSnapshot(prisma)
  .then((f) => console.log('Đã lưu bản chụp dữ liệu demo:', f))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
