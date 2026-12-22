import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Checkbox, Col, Form, Input, Row, Select, Typography } from 'antd';
import dayjs from 'dayjs';
import { homeFor, useAuth } from '../auth';
import { errorMessage, post } from '../api';
import DateInput from '../components/DateInput';
import { AuthShell } from './Login';

/** BN1 Đăng ký tài khoản. Ô đồng ý xử lý dữ liệu sức khỏe tách riêng (Nghị định 356/2025/NĐ-CP). */
export default function Register() {
  const { register } = useAuth();
  const nav = useNavigate();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [form] = Form.useForm();
  const [otpInfo, setOtpInfo] = useState<{ email: string; devCode?: string }>();
  const [sending, setSending] = useState(false);
  const [wait, setWait] = useState(0);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const sendOtp = async () => {
    try {
      await form.validateFields(['email']);
    } catch {
      return;
    }
    const email = form.getFieldValue('email');
    setSending(true);
    setError(undefined);
    try {
      const res = await post<{ sent: boolean; devCode?: string }>('/auth/otp', { email });
      setOtpInfo({ email, devCode: res.devCode });
      setWait(60);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setSending(false);
    }
  };

  const submit = async (v: any) => {
    setLoading(true);
    setError(undefined);
    try {
      const user = await register({ ...v, dob: v.dob?.format('YYYY-MM-DD') });
      nav(homeFor(user), { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <Card style={{ width: '100%', maxWidth: 480 }} variant="borderless">
        <Typography.Title level={3} style={{ marginTop: 0 }}>
          Tạo tài khoản bệnh nhân
        </Typography.Title>
        {error && <Alert type="error" showIcon title={error} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" onFinish={submit} requiredMark="optional">
          <Form.Item name="fullName" label="Họ và tên" rules={[{ required: true, message: 'Nhập họ tên' }]}>
            <Input />
          </Form.Item>
          <Row gutter={12}>
            <Col span={14}>
              <Form.Item name="dob" label="Ngày sinh">
                <DateInput disabledDate={(d) => d.isAfter(dayjs())} />
              </Form.Item>
            </Col>
            <Col span={10}>
              <Form.Item name="gender" label="Giới tính">
                <Select options={[{ value: 'NAM', label: 'Nam' }, { value: 'NU', label: 'Nữ' }, { value: 'KHAC', label: 'Khác' }]} />
              </Form.Item>
            </Col>
          </Row>
          <Form.Item label="Email" required>
            <Row gutter={8} wrap={false}>
              <Col flex="auto">
                <Form.Item name="email" noStyle rules={[{ required: true, type: 'email', message: 'Email không hợp lệ' }]}>
                  <Input
                    autoComplete="email"
                    onChange={(e) => {
                      // Đổi email sau khi đã gửi mã: mã cũ không dùng được cho email mới, phải gửi lại.
                      if (otpInfo && e.target.value.trim().toLowerCase() !== otpInfo.email.trim().toLowerCase()) {
                        setOtpInfo(undefined);
                        setWait(0);
                        form.setFieldValue('otp', undefined);
                      }
                    }}
                  />
                </Form.Item>
              </Col>
              <Col>
                <Button onClick={sendOtp} loading={sending} disabled={wait > 0}>
                  {wait > 0 ? `Gửi lại (${wait}s)` : otpInfo ? 'Gửi lại mã' : 'Gửi mã xác thực'}
                </Button>
              </Col>
            </Row>
          </Form.Item>
          {otpInfo && (
            <Alert
              type={otpInfo.devCode ? 'warning' : 'success'}
              showIcon
              style={{ marginBottom: 16 }}
              title={`Đã gửi mã 6 số tới ${otpInfo.email}. Mã có hiệu lực 10 phút.`}
              description={
                otpInfo.devCode ? (
                  <>
                    Máy chủ chưa cấu hình gửi email (SMTP), nên mã được hiển thị tại đây để thử: <b style={{ letterSpacing: 2 }}>{otpInfo.devCode}</b>
                  </>
                ) : undefined
              }
            />
          )}
          <Form.Item name="otp" label="Mã xác thực email" rules={[{ required: true, pattern: /^\d{6}$/, message: 'Nhập mã 6 số đã gửi tới email' }]}>
            <Input maxLength={6} inputMode="numeric" placeholder="6 chữ số" style={{ letterSpacing: 4 }} />
          </Form.Item>
          <Form.Item name="phone" label="Số điện thoại" rules={[{ pattern: /^0\d{9,10}$/, message: 'Số điện thoại không hợp lệ' }]}>
            <Input autoComplete="tel" />
          </Form.Item>
          <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, min: 6, message: 'Tối thiểu 6 ký tự' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="consent"
            valuePropName="checked"
            rules={[{ validator: (_, v) => (v ? Promise.resolve() : Promise.reject(new Error('Cần đồng ý để sử dụng dịch vụ'))) }]}
          >
            <Checkbox>
              Tôi đồng ý cho phòng khám thu thập và xử lý dữ liệu sức khỏe của tôi. Dữ liệu này là dữ liệu cá nhân nhạy cảm, chỉ tôi, bác sĩ khám cho tôi và
              quản trị viên phụ trách chuyên môn (để kiểm tra chéo) được xem bệnh án; dược sĩ chỉ xem đơn thuốc và thông tin dị ứng.
            </Checkbox>
          </Form.Item>
          <Button type="primary" htmlType="submit" block size="large" loading={loading}>
            Đăng ký
          </Button>
        </Form>
        <div style={{ marginTop: 16, textAlign: 'center' }}>
          Đã có tài khoản? <Link to="/dang-nhap">Đăng nhập</Link>
        </div>
      </Card>
    </AuthShell>
  );
}
