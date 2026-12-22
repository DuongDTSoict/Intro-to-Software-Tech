# Phòng khám Tai Mũi Họng Việt Tâm

Ứng dụng web cho phòng khám chuyên khoa Tai Mũi Họng, làm theo tài liệu "Hệ thống quản lý phòng khám". Hệ thống phục vụ trọn một lượt khám: đặt lịch, tiếp nhận, khám, cận lâm sàng (xét nghiệm, đo thính lực, nội soi, X-quang xoang), kê đơn, thu tiền và phát thuốc. Có trang giới thiệu công khai (đội ngũ bác sĩ, bệnh thường gặp, bảng giá) và 5 vai trò: bệnh nhân, lễ tân, bác sĩ (khám và cận lâm sàng), dược sĩ, quản trị viên.

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Giao diện | React 19, Vite, Ant Design 6 (TypeScript) |
| Máy chủ | NestJS 11, REST API, Swagger tại `/api/docs` |
| Cơ sở dữ liệu | SQL Server qua Prisma 6 |
| Đăng nhập | JWT 30 phút cho nhân viên, 2 giờ cho bệnh nhân, kèm refresh token |
| Cập nhật tức thời | Socket.IO (máy chủ báo "khu vực vừa đổi", giao diện tự tải lại) |
| Thanh toán | VNPAY sandbox (HMAC-SHA512, IPN), có cổng giả lập khi chưa có mã TmnCode |
| Email | Nodemailer qua SMTP; chưa cấu hình thì thư được lưu ở trang "Email hệ thống" |
| Báo cáo | ExcelJS, xuất `.xlsx` |

## Chạy trên máy mới

Cần có:
1. **Node.js 22.18+** trở lên (khuyến nghị để chạy trực tiếp unit test TypeScript; bản cũ hơn vẫn build và chạy server bình thường).
2. **SQL Server** (bản Express là đủ), đăng nhập bằng Windows. Bật TCP/IP ở cổng 1433: mở *SQL Server Configuration Manager* → *SQL Server Network Configuration* → *Protocols for SQLEXPRESS* → bật **TCP/IP** → trong *IP Addresses*, mục *IPAll* đặt **TCP Port = 1433** → khởi động lại dịch vụ SQL Server.

Sau đó chạy:

```bat
start.bat
```

Lần đầu, script tự làm hết: cài thư viện, tạo `server/.env` (kèm khóa mã hóa ngẫu nhiên), tạo cơ sở dữ liệu `PhongKham`, **nạp đầy đủ dữ liệu demo**, build rồi mở trang đăng nhập http://localhost:3000/dang-nhap (mỗi lần chạy lại đều phải đăng nhập lại). Những lần sau chỉ cần chạy lại `start.bat`.

Dùng SQL Server khác (tài khoản `sa`, máy khác...) thì sửa `DATABASE_URL` trong `server/.env` trước khi chạy.

## Dữ liệu demo

Dữ liệu nằm trong `server/prisma/demo-data.json.gz` và được nạp khi cơ sở dữ liệu còn trống. Khi nạp, mọi ngày tháng được dời để "hôm nay" là ngày chạy máy, nên mở ra là thấy ngay hàng đợi, lịch hẹn, kết quả xét nghiệm của hôm nay:
- 7 bác sĩ (5 khám, 1 xét nghiệm - thăm dò chức năng, 1 nội soi - chẩn đoán hình ảnh), lịch làm việc thứ 2 đến thứ 7.
- 136 hồ sơ bệnh nhân (89 có tài khoản), khoảng 470 lượt khám trong 5 tuần với bệnh án ICD-10 Tai Mũi Họng, cận lâm sàng có kết quả, đơn thuốc, hóa đơn (tiền mặt, VNPAY, đã hoàn tiền).
- Hôm nay: người đang chờ, đang khám, chờ kết quả, chờ thanh toán, chờ phát thuốc ở mọi phòng.
- Lịch hẹn 2 tuần tới, 21 loại thuốc theo lô (có thuốc sắp hết, lô sắp hết hạn), nhật ký thao tác, email đã gửi.

**Dữ liệu cố định để demo.** Đến hết ngày `DEMO_ROLL_UNTIL` trong `server/.env` (mặc định 30/12/2026), mỗi ngày mới máy chủ tự khôi phục đúng bộ dữ liệu này và dời ngày lên hôm nay. Thao tác thử trong ngày sẽ được xóa vào ngày hôm sau.

| Lệnh (trong `server/`) | Tác dụng |
|---|---|
| `npm run demo:reset` | Khôi phục dữ liệu demo ngay, không cần đợi sang ngày |
| `npm run demo:snapshot` | Lưu dữ liệu hiện tại làm bản demo mới (bản lưu ở `backup/`, không đưa lên git) |
| `npm run demo:export` | Xuất dữ liệu hiện tại ra `prisma/demo-data.json.gz` để đưa lên git (tự thay email thật, đặt mật khẩu về 123456) |
| `npm run db:reset` | Xóa sạch cơ sở dữ liệu rồi nạp lại dữ liệu demo |

Số định danh (CCCD) được mã hóa bằng `DATA_KEY` trong `server/.env`. Nếu `.env` bị tạo lại hoặc chép từ máy khác sau khi đã nạp dữ liệu, CCCD sẽ hiện "[không giải mã được]": chỉ cần chạy lại `start.bat` (hoặc `npm run db:seed`), hệ thống tự mã hóa lại bằng khóa hiện tại.

Nếu khi nạp có báo "Không chụp được bản demo", là do dịch vụ SQL Server không có quyền ghi vào thư mục `backup`. Dữ liệu vẫn dùng bình thường; hệ thống tự thử lưu vào thư mục backup mặc định của SQL Server hoặc chạy `npm run demo:snapshot`.

## Chạy khi phát triển

```bash
cd server
cp .env.example .env        # sửa DATABASE_URL nếu cần
npm install
npx prisma db push          # tạo bảng
npm run db:seed             # nạp dữ liệu demo
npm run dev                 # API ở http://localhost:3000/api

cd ../web
npm install
npm run dev                 # giao diện ở http://localhost:5173 (tự chuyển /api sang cổng 3000)
```

Kiểm thử qua API, khi máy chủ đang chạy (hai script này tạo thêm dữ liệu thật mỗi lần chạy; dùng `npm run demo:reset` để khôi phục):

```bash
node server/scripts/e2e-flow.mjs
node server/scripts/e2e-features.mjs
```

## Tài khoản mẫu (mật khẩu `123456`)

| Vai trò | Email |
|---|---|
| Bệnh nhân | benhnhan@phongkham.vn (có hồ sơ người thân, dị ứng Penicillin) |
| Lễ tân | letan@phongkham.vn |
| Bác sĩ khám | bs.an@phongkham.vn, bs.binh@, bs.chi@ (trẻ em), bs.dung@ (mũi xoang), bs.em@ (tai - thính học) |
| Bác sĩ cận lâm sàng | bs.xn@phongkham.vn (xét nghiệm, thính lực), bs.sa@phongkham.vn (nội soi, X-quang) |
| Dược sĩ | duocsi@phongkham.vn |
| Quản trị viên | admin@phongkham.vn |

Mọi bệnh nhân có tài khoản (email `...@example.com`) cũng dùng mật khẩu `123456`.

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
- Khách đã trả qua VNPAY nhưng hóa đơn không ghi nhận được (link hết hạn, đổi số tiền, thiếu kho): giao dịch vào tab *Cần hoàn VNPAY* ở trang Hóa đơn để quản trị viên hoàn và xác nhận.
- Thu tiền thuốc thì giữ chỗ trong kho; dược sĩ phát thì mới trừ kho.
- Bệnh án tự khóa khi lượt khám hoàn tất.
- Quản trị viên (người phụ trách chuyên môn) đọc được bệnh án qua *Nhật ký truy cập* để kiểm tra chéo với bác sĩ, không sửa được; mỗi lần mở chi tiết đều được ghi lại; câu đồng ý lúc đăng ký có nêu.
- Dị ứng Penicillin được cảnh báo khi kê cả nhóm Penicillin lẫn Cephalosporin (dị ứng chéo) và ngược lại; bác sĩ phải ghi lý do mới kê tiếp được.
- Tạm hoãn đưa bệnh nhân xuống cuối hàng chờ; "Gọi bệnh nhân tiếp theo" bỏ qua họ cho tới khi bác sĩ bấm "Gọi vào".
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
