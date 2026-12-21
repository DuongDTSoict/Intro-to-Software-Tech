import { useMemo, useState } from 'react';
import { Alert, Button, Card, Descriptions, Radio, Result, Space, Typography } from 'antd';
import { CheckCircleOutlined, CloseCircleOutlined, ExperimentOutlined } from '@ant-design/icons';
import { errorMessage, post } from '../../api';
import { money } from '../../format';

const BANKS = [
  { value: 'NCB', label: 'NCB (thẻ thử nghiệm)' },
  { value: 'VCB', label: 'Vietcombank' },
  { value: 'TCB', label: 'Techcombank' },
  { value: 'VNPAYQR', label: 'Quét mã QR' },
];

/**
 * Cổng thanh toán giả lập, chỉ dùng khi chưa cấu hình VNPAY sandbox.
 * Nhận đúng đường dẫn có chữ ký mà máy chủ tạo cho VNPAY; máy chủ kiểm tra chữ ký rồi tự gửi IPN có ký như VNPAY.
 */
export default function MockGateway() {
  const query = window.location.search.slice(1);
  const p = useMemo(() => Object.fromEntries(new URLSearchParams(query)), [query]);
  const [bank, setBank] = useState('NCB');
  const [busy, setBusy] = useState<'ok' | 'cancel'>();
  const [error, setError] = useState<string>();
  const amount = Number(p.vnp_Amount ?? 0) / 100;
  const exp = p.vnp_ExpireDate ?? '';
  const expText = exp.length === 14 ? `${exp.slice(8, 10)}:${exp.slice(10, 12)} ngày ${exp.slice(6, 8)}/${exp.slice(4, 6)}/${exp.slice(0, 4)}` : '';

  const pay = async (success: boolean) => {
    setBusy(success ? 'ok' : 'cancel');
    setError(undefined);
    try {
      const res = await post<{ returnUrl: string }>('/payments/vnpay/mock-pay', { query, success, bankCode: bank });
      window.location.href = res.returnUrl;
    } catch (e) {
      setError(errorMessage(e));
      setBusy(undefined);
    }
  };

  return (
    <div style={{ minHeight: '100vh', background: '#f1f5f9', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
      <Card style={{ width: '100%', maxWidth: 480 }}>
        <Space align="center" style={{ marginBottom: 12 }}>
          <ExperimentOutlined style={{ fontSize: 28, color: '#0f766e' }} />
          <div>
            <Typography.Title level={4} style={{ margin: 0 }}>Cổng thanh toán thử nghiệm</Typography.Title>
            <Typography.Text type="secondary">Giả lập VNPAY sandbox · không trừ tiền thật</Typography.Text>
          </div>
        </Space>
        {!p.vnp_TxnRef ? (
          <Result status="warning" title="Thiếu thông tin giao dịch" subTitle="Hãy mở trang này từ nút “Thanh toán VNPAY” ở màn hình thu tiền." />
        ) : (
          <>
            {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 12 }} />}
            <Descriptions column={1} size="small" bordered style={{ marginBottom: 16 }}>
              <Descriptions.Item label="Số tiền"><b style={{ fontSize: 18 }}>{money(amount)}</b></Descriptions.Item>
              <Descriptions.Item label="Nội dung">{p.vnp_OrderInfo}</Descriptions.Item>
              <Descriptions.Item label="Mã giao dịch">{p.vnp_TxnRef}</Descriptions.Item>
              {expText && <Descriptions.Item label="Hết hạn lúc">{expText}</Descriptions.Item>}
            </Descriptions>
            <Typography.Text strong>Chọn phương thức</Typography.Text>
            <Radio.Group value={bank} onChange={(e) => setBank(e.target.value)} style={{ display: 'flex', flexDirection: 'column', gap: 8, margin: '8px 0 20px' }} options={BANKS} />
            <Space style={{ width: '100%' }} orientation="vertical">
              <Button type="primary" size="large" block icon={<CheckCircleOutlined />} loading={busy === 'ok'} disabled={!!busy} onClick={() => pay(true)}>
                Xác nhận thanh toán
              </Button>
              <Button size="large" block danger icon={<CloseCircleOutlined />} loading={busy === 'cancel'} disabled={!!busy} onClick={() => pay(false)}>
                Hủy giao dịch
              </Button>
            </Space>
          </>
        )}
      </Card>
    </div>
  );
}
