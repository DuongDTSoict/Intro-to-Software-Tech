# Hệ thống quản lý phòng khám

Ứng dụng web cho phòng khám ngoại trú, làm theo tài liệu "Hệ thống quản lý phòng khám". Hệ thống phục vụ trọn một lượt khám: đặt lịch, tiếp nhận, khám, cận lâm sàng, kê đơn, thu tiền và phát thuốc. Có 5 vai trò: bệnh nhân, lễ tân, bác sĩ (khám và cận lâm sàng), dược sĩ, quản trị viên.

Phiên bản ASP.NET Web Forms cũ vẫn nằm ở thư mục `Code/` của repo, chỉ dùng để tham khảo nghiệp vụ.

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Giao diện | React 19, Vite, Ant Design 6 (TypeScript) |
| Máy chủ | NestJS 11, REST API, Swagger tại `/api/docs` |
| Cơ sở dữ liệu | SQL Server qua Prisma 6 (đổi sang PostgreSQL: sửa `provider` trong `server/prisma/schema.prisma` và `DATABASE_URL`) |
| Đăng nhập | JWT 30 phút cho nhân viên, 2 giờ cho bệnh nhân, kèm refresh token |
| Cập nhật tức thời | Socket.IO (máy chủ báo "khu vực vừa đổi", giao diện tự tải lại) |
| Thanh toán | VNPAY sandbox (HMAC-SHA512, IPN), có cổng giả lập khi chưa có mã TmnCode |
| Email | Nodemailer qua SMTP; chưa cấu hình thì thư được lưu ở trang "Email hệ thống" |
| Báo cáo | ExcelJS, xuất `.xlsx` |

## Chạy nhanh

Cần có Node.js 20 trở lên, và SQL Server đã bật TCP/IP ở cổng 1433.

```bat
clinic\start.bat
```

Script sẽ build giao diện, tạo bảng, nạp dữ liệu mẫu rồi mở http://localhost:3000.

## Chạy khi phát triển

```bash
cd clinic/server
cp .env.example .env        # sửa DATABASE_URL nếu cần
npm install
npx prisma db push          # tạo bảng
npm run db:seed             # dữ liệu mẫu + ràng buộc chống đặt trùng
npm run dev                 # API ở http://localhost:3000/api

cd ../web
npm install
npm run dev                 # giao diện ở http://localhost:5173 (tự chuyển /api sang cổng 3000)
```

Kiểm thử qua API, khi máy chủ đang chạy:

```bash
node clinic/server/scripts/e2e-flow.mjs       # 27 kiểm tra: trọn luồng 9 bước, phân quyền, quy tắc đặt lịch, thu tiền, kho, nhật ký
node clinic/server/scripts/e2e-features.mjs   # 24 kiểm tra: OTP, VNPAY (chữ ký sai, sửa số tiền, IPN gửi lại), Excel, email, mã hóa, Socket.IO
```

Hai script này tạo thêm dữ liệu thật (lượt khám, hóa đơn, tài khoản thử) mỗi lần chạy.

## Dữ liệu mẫu

`npm run db:seed` chỉ thêm vào, không xóa gì. Gồm:
- 10 tài khoản nhân viên, 6 chuyên khoa, 7 phòng, 10 dịch vụ.
- 11 thuốc theo lô. Có lô đã hết hạn, lô sắp hết hạn và thuốc dưới mức tồn tối thiểu, để thử cảnh báo kho.
- Khoảng 35 bệnh nhân, số định danh được mã hóa.
- 45 ngày lịch sử khám (khoảng 170 lượt): bệnh án, cận lâm sàng có kết quả, đơn thuốc đã phát theo lô, hóa đơn trả tiền mặt hoặc VNPAY.
- Lịch hẹn cho 10 ngày tới, và một số lịch hẹn cũ đã hủy hoặc vắng mặt.

Muốn tạo lại từ đầu thì tự chạy `npm run db:reset`. Lệnh này xóa sạch cơ sở dữ liệu.

Hôm demo, chạy `npm run demo:today` (trong `server/`) để có lịch hẹn của đúng ngày đó: khoảng 6 lịch cho mỗi bác sĩ khám, không trùng giờ, một số lịch đã hủy. Thêm tham số để đổi số lịch, ví dụ `npm run demo:today -- 10`.

## Tài khoản mẫu (mật khẩu `123456`)

| Vai trò | Email |
|---|---|
| Bệnh nhân | benhnhan@phongkham.vn (có hồ sơ người thân, dị ứng Penicillin) |
| Lễ tân | letan@phongkham.vn |
| Bác sĩ khám | bs.an@phongkham.vn, bs.binh@, bs.chi@, bs.dung@, bs.em@ |
| Bác sĩ cận lâm sàng | bs.xn@phongkham.vn (xét nghiệm), bs.sa@phongkham.vn (siêu âm, X-quang) |
| Dược sĩ | duocsi@phongkham.vn |
| Quản trị viên | admin@phongkham.vn |

## Chức năng đã làm

| Phân hệ | Mã chức năng |
|---|---|
| Bệnh nhân | BN1 đăng ký có mã xác thực email (OTP 6 số, hết hạn 10 phút, tối đa 5 lần nhập sai) và ô đồng ý xử lý dữ liệu sức khỏe, BN2 hồ sơ + người thân, BN3 đặt lịch, BN4 hủy lịch (trước giờ khám 1 tiếng), BN5 theo dõi số thứ tự, BN6 lịch sử + in đơn thuốc PDF |
| Lễ tân | LT1 tra cứu, lập hồ sơ; LT2 lịch hẹn (đặt hộ, đổi giờ, hủy, danh sách cần đổi khi bác sĩ nghỉ); LT3 tiếp nhận; LT4 gợi ý phòng ít người chờ; LT5 hóa đơn tự lập; LT6 thu tiền mặt hoặc VNPAY, in hóa đơn |
| Bác sĩ | BS1 hàng đợi theo thứ tự ưu tiên; BS2 bệnh sử, thuốc đang dùng; BS3 bệnh án ICD-10; BS4 chỉ định cận lâm sàng; BS5 nhập kết quả, đính kèm ảnh hoặc PDF; BS6 kê đơn có cảnh báo; BS7 hẹn tái khám |
| Dược sĩ | DS1 đơn chờ phát kèm dị ứng; DS2 phát thuốc theo lô có hạn dùng gần nhất trước; DS3 nhập kho theo lô; DS4 kiểm kê, hủy lô hết hạn, cảnh báo |
| Quản trị | QT1 nhân sự; QT2 phòng, lịch làm việc; QT3 thuốc; QT4 dịch vụ có lịch sử giá; QT5 báo cáo, xuất Excel `.xlsx` gồm 4 trang (tổng quan, theo ngày, theo bác sĩ, theo dịch vụ); duyệt hoàn tiền |
| Dùng chung | HT1 email: xác nhận đặt, đổi, hủy lịch và nhắc lịch trước 24 giờ (quét mỗi 10 phút); HT2 nhật ký truy cập |

Các quy tắc nghiệp vụ được kiểm tra ở máy chủ:
- Chống đặt trùng khung giờ bằng chỉ mục duy nhất có điều kiện trong cơ sở dữ liệu.
- Mỗi hồ sơ chỉ có một lịch hẹn cho mỗi chuyên khoa trong một ngày.
- Đến muộn quá 15 phút thì mất ưu tiên theo giờ hẹn.
- Thu tiền cận lâm sàng trước khi làm.
- Hóa đơn đã thu không sửa được, chỉ hoàn tiền khi có quản trị viên duyệt.
- Thu tiền thuốc thì giữ chỗ trong kho; dược sĩ phát thì mới trừ kho.
- Bệnh án tự khóa khi lượt khám hoàn tất.
- Đơn thuốc tối đa 30 ngày, hoặc 90 ngày cho bệnh mạn tính.
- Khóa tài khoản tạm thời sau 5 lần sai mật khẩu.
- Nhân viên tự đăng xuất sau 30 phút không thao tác.
- VNPAY: hóa đơn chỉ chuyển "đã thu" qua IPN. IPN phải qua 4 bước kiểm tra: chữ ký (97), đơn tồn tại (01), số tiền (04), trạng thái (02). IPN gửi lại không được ghi nhận lần hai. Đường dẫn thanh toán hết hạn sau 15 phút.
- Số định danh và tệp kết quả cận lâm sàng được mã hóa AES-256-GCM khi lưu, khóa đặt ở `DATA_KEY`.

## Cấu hình dịch vụ ngoài (`server/.env`)

Xem `server/.env.example`. Chưa điền thì hệ thống vẫn chạy đủ luồng ở chế độ thử.

| Biến | Dùng cho | Chưa điền thì |
|---|---|---|
| `VNPAY_TMN_CODE`, `VNPAY_HASH_SECRET` | VNPAY sandbox (đăng ký tại sandbox.vnpayment.vn/devreg) | Dùng cổng giả lập `/vnpay-mock`: cùng cách ký, cùng IPN |
| `PUBLIC_URL` | ReturnUrl và IPN. VNPAY cần gọi được địa chỉ HTTPS công khai, ví dụ ngrok | Lấy theo địa chỉ đang truy cập |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` | Gửi email thật | Thư chỉ ghi vào trang "Email hệ thống". Mã OTP hiện ngay trên form đăng ký |
| `DATA_KEY` | Khóa mã hóa dữ liệu | Dùng khóa phát triển. **Không đổi khóa sau khi đã có dữ liệu** |

Với VNPAY thật, đặt URL IPN `https://<địa chỉ công khai>/api/payments/vnpay/ipn` trong trang quản trị merchant sandbox của VNPAY.

## Còn lại

- Kết nối VNPAY sandbox thật và SMTP thật: chỉ cần điền khóa vào `.env` (xem bảng trên), không phải sửa mã.
- Gửi SMS (tài liệu để ở mức tùy chọn).
