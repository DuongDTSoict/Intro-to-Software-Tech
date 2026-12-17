// Chụp dữ liệu hiện tại làm bản chuẩn cho demo. Dùng: npm run demo:snapshot  (cần build server trước)
// Mỗi ngày mới (tới DEMO_ROLL_UNTIL trong .env), máy chủ tự khôi phục bản này và dời ngày lên hôm nay.
require('dotenv').config();
const { PrismaClient } = require('@prisma/client');
const { takeSnapshot } = require('../dist/common/demo-dates');
const prisma = new PrismaClient();
takeSnapshot(prisma)
  .then((f) => console.log('Đã lưu bản chụp dữ liệu demo:', f))
  .catch((e) => { console.error(e.message); process.exitCode = 1; })
  .finally(() => prisma.$disconnect());
