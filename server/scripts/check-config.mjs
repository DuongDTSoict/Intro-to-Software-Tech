// Kiểm tra cấu hình trong server/.env.  Chạy:  npm run check            (chỉ kiểm tra)
//                                             npm run check -- ban@gmail.com   (gửi thêm 1 email thử)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const envFile = path.join(root, '.env');
if (!fs.existsSync(envFile)) {
  console.log('LỖI  Không thấy server/.env. Sao chép .env.example thành .env trước.');
  process.exit(1);
}
const { loadEnvFile } = require('./load-env.cjs');
loadEnvFile();
const E = process.env;
const ok = (m) => console.log(`  ĐẠT   ${m}`);
const warn = (m) => console.log(`  CHÚ Ý ${m}`);
const bad = (m) => { console.log(`  LỖI   ${m}`); errors++; };
let errors = 0;

console.log('\n1. Cơ sở dữ liệu');
try {
  const { PrismaClient } = require('@prisma/client');
  const prisma = new PrismaClient();
  const [patients, visits] = await Promise.all([prisma.patient.count(), prisma.visit.count()]);
  ok(`Kết nối được. ${patients} bệnh nhân, ${visits} lượt khám.`);
  await prisma.$disconnect();
} catch (e) {
  bad(`Không kết nối được: ${String(e.message).split('\n').slice(-2).join(' ')}`);
}

console.log('\n2. Bảo mật');
if (!E.DATA_KEY) bad('Chưa có DATA_KEY: số định danh đang mã hóa bằng khóa phát triển.');
else if (E.DATA_KEY.length < 32) warn('DATA_KEY ngắn, nên dùng chuỗi ngẫu nhiên từ 32 ký tự.');
else ok('Có DATA_KEY. Nhớ cất một bản sao ở chỗ an toàn, mất khóa là mất dữ liệu đã mã hóa.');
if (!E.JWT_SECRET || /doi-chuoi|dev/i.test(E.JWT_SECRET)) warn('JWT_SECRET còn là giá trị mẫu. Đổi trước khi đưa lên máy chủ thật (đổi xong mọi người phải đăng nhập lại).');
else ok('JWT_SECRET đã đặt riêng.');
if (!E.JWT_REFRESH_SECRET || /doi-chuoi|dev/i.test(E.JWT_REFRESH_SECRET)) warn('JWT_REFRESH_SECRET còn là giá trị mẫu hoặc bị thiếu. Đổi trước khi đưa lên máy chủ thật.');
else ok('JWT_REFRESH_SECRET đã đặt riêng.');

console.log('\n3. Email (SMTP)');
if (!E.SMTP_HOST) {
  warn('Chưa điền SMTP_HOST: email chỉ lưu ở trang "Email hệ thống", mã OTP hiện trên form đăng ký.');
} else {
  const nodemailer = require('nodemailer');
  const port = Number(E.SMTP_PORT) || 587;
  const t = nodemailer.createTransport({ host: E.SMTP_HOST, port, secure: port === 465, auth: E.SMTP_USER ? { user: E.SMTP_USER, pass: E.SMTP_PASS } : undefined });
  try {
    await t.verify();
    ok(`Đăng nhập SMTP ${E.SMTP_HOST}:${port} thành công (${E.SMTP_USER}).`);
    const to = process.argv[2];
    if (to) {
      await t.sendMail({ from: E.MAIL_FROM || E.SMTP_USER, to, subject: 'Thử email từ hệ thống phòng khám', html: '<p>Cấu hình email hoạt động.</p>' });
      ok(`Đã gửi email thử tới ${to}. Kiểm tra hộp thư (cả mục Spam).`);
    } else warn('Muốn gửi thử 1 email: npm run check -- ban@gmail.com');
  } catch (e) {
    bad(`SMTP lỗi: ${e.message}`);
    if (/535|Username and Password not accepted|BadCredentials/i.test(e.message))
      console.log('         → Gmail: phải dùng "Mật khẩu ứng dụng" 16 ký tự (myaccount.google.com/apppasswords), không dùng mật khẩu Gmail thường.');
  }
}

console.log('\n4. VNPAY');
if (!E.VNPAY_TMN_CODE) {
  warn('Chưa điền VNPAY_TMN_CODE: đang dùng cổng thanh toán giả lập.');
} else {
  if (!E.VNPAY_HASH_SECRET) bad('Có VNPAY_TMN_CODE nhưng thiếu VNPAY_HASH_SECRET.');
  else {
    const sig = crypto.createHmac('sha512', E.VNPAY_HASH_SECRET).update('vnp_Amount=100').digest('hex');
    ok(`TmnCode ${E.VNPAY_TMN_CODE}, HashSecret dài ${E.VNPAY_HASH_SECRET.length} ký tự, ký thử HMAC-SHA512 được (${sig.slice(0, 8)}…).`);
  }
  if (!E.PUBLIC_URL) bad('Dùng VNPAY thật thì cần PUBLIC_URL (địa chỉ HTTPS công khai, vd. ngrok) để VNPAY gọi IPN về.');
}

console.log('\n5. Địa chỉ công khai (PUBLIC_URL)');
if (!E.PUBLIC_URL) warn('Chưa đặt. Chỉ truy cập được trên máy này (http://localhost:3000).');
else if (!E.PUBLIC_URL.startsWith('https://')) bad('PUBLIC_URL phải bắt đầu bằng https://');
else {
  try {
    const r = await fetch(E.PUBLIC_URL.replace(/\/$/, '') + '/api/payments/vnpay/ipn', { headers: { 'ngrok-skip-browser-warning': '1' } });
    const j = await r.json().catch(() => null);
    if (j?.RspCode === '97') ok(`${E.PUBLIC_URL} gọi được tới máy chủ (IPN trả 97 khi thiếu chữ ký, đúng như mong đợi).`);
    else bad(`${E.PUBLIC_URL} trả về HTTP ${r.status}, không phải máy chủ phòng khám. Máy chủ và ngrok đã bật chưa?`);
  } catch (e) {
    bad(`Không gọi được ${E.PUBLIC_URL}: ${e.message}`);
  }
}

console.log(errors ? `\n${errors} lỗi cần sửa trong server/.env, sửa xong khởi động lại máy chủ.\n` : '\nCấu hình ổn. Nhớ khởi động lại máy chủ sau mỗi lần sửa .env.\n');
process.exit(errors ? 1 : 0);
