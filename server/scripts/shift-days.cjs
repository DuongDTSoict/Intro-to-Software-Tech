// Dời toàn bộ dữ liệu demo theo ngày, để ngày có dữ liệu mới nhất trở thành ngày chỉ định.
// Dùng: npm run demo:shift -- 2026-12-30   (bỏ trống = hôm nay). Cần build server trước (npm run build).
// Ngày sinh bệnh nhân không bị đổi.
const { PrismaClient } = require('@prisma/client');
const { shiftDataTo } = require('../dist/common/demo-dates');

(async () => {
  const prisma = new PrismaClient();
  try {
    const target = process.argv[2] || new Date().toLocaleDateString('sv-SE'); // yyyy-mm-dd theo giờ máy
    if (!/^\d{4}-\d{2}-\d{2}$/.test(target)) throw new Error('Ngày phải có dạng yyyy-mm-dd');
    const r = await shiftDataTo(prisma, target);
    if (!r.from) console.log('Chưa có lượt khám nào.');
    else if (!r.days) console.log(`Dữ liệu đã ở ngày ${target}, không cần dời.`);
    else console.log(`Đã dời dữ liệu ${r.days > 0 ? '+' : ''}${r.days} ngày: ${r.from} -> ${target}`);
  } finally {
    await prisma.$disconnect();
  }
})().catch((e) => { console.error(e.message); process.exit(1); });
