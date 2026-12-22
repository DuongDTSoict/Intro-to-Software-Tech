import { useState } from 'react';
import { Button, Card, Result, Typography } from 'antd';
import { money } from '../../format';

const CODES: Record<string, string> = {
  '00': 'Giao dịch thành công',
  '07': 'Trừ tiền thành công nhưng giao dịch bị nghi ngờ',
  '09': 'Thẻ/tài khoản chưa đăng ký Internet Banking',
  '11': 'Đã hết hạn chờ thanh toán',
  '12': 'Thẻ/tài khoản bị khóa',
  '24': 'Khách hàng hủy giao dịch',
  '51': 'Tài khoản không đủ số dư',
  '65': 'Vượt hạn mức giao dịch trong ngày',
  '75': 'Ngân hàng đang bảo trì',
  '99': 'Lỗi khác',
};

/** Trang ReturnUrl: chỉ hiển thị kết quả. Trạng thái hóa đơn do IPN quyết định. */
export default function PaymentResult() {
  const [closeHint, setCloseHint] = useState(false);
  const p = Object.fromEntries(new URLSearchParams(window.location.search));
  const valid = p.valid === '1';
  const success = valid && p.code === '00';
  const paid = p.paid === '1';
  const refund = success && p.refund === '1'; // tiền đã trừ nhưng hóa đơn đã thu cách khác hoặc đổi số tiền
  const invoice = p.invoice ? `HD${p.invoice.padStart(6, '0')}` : '';
  const handleClose = () => {
    window.close();
    window.setTimeout(() => setCloseHint(true), 200);
  };
  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <Card style={{ width: '100%', maxWidth: 520 }}>
        <Result
          status={!valid || refund ? 'warning' : success ? 'success' : 'error'}
          title={!valid ? 'Không xác thực được kết quả' : refund ? 'Đã trừ tiền, chờ phòng khám hoàn lại' : success ? 'Thanh toán thành công' : 'Thanh toán không thành công'}
          subTitle={
            !valid
              ? 'Chữ ký dữ liệu trả về không hợp lệ. Vui lòng liên hệ quầy thu ngân.'
              : `${CODES[p.code] ?? `Mã ${p.code}`}${invoice ? ` · Hóa đơn ${invoice}` : ''} · ${money(Number(p.amount || 0))}`
          }
          extra={[
            <Button key="close" type="primary" onClick={handleClose}>
              Đóng trang này
            </Button>,
            <Button key="home" onClick={() => { window.location.href = '/'; }}>
              Về trang chủ
            </Button>,
          ]}
        />
        {closeHint && (
          <Typography.Paragraph type="warning" style={{ textAlign: 'center', marginBottom: 8 }}>
            Trình duyệt chặn tự đóng tab — bạn có thể đóng tab này thủ công hoặc bấm &ldquo;Về trang chủ&rdquo;.
          </Typography.Paragraph>
        )}
        {success && (
          <Typography.Paragraph type="secondary" style={{ textAlign: 'center', marginBottom: 0 }}>
            {refund ? 'Giao dịch không khớp hóa đơn (hóa đơn đã thu cách khác hoặc đã đổi số tiền). Vui lòng báo quầy thu ngân để được hoàn tiền.' : paid ? 'Phòng khám đã ghi nhận thanh toán.' : 'Phòng khám đang chờ xác nhận từ VNPAY, hóa đơn sẽ tự cập nhật trong giây lát.'} Mã giao dịch: {p.ref}
          </Typography.Paragraph>
        )}
      </Card>
    </div>
  );
}
