import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Form, Input, Space, Typography } from 'antd';
import { ClockCircleOutlined, EnvironmentOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { homeFor, useAuth } from '../auth';
import { errorMessage } from '../api';
import { CLINIC_ADDRESS } from '../clinic';
import Brand from '../components/Brand';

const DEMO = [
  ['Bệnh nhân', 'benhnhan@phongkham.vn'],
  ['Lễ tân', 'letan@phongkham.vn'],
  ['Bác sĩ khám', 'bs.an@phongkham.vn'],
  ['Bác sĩ CLS', 'bs.xn@phongkham.vn'],
  ['Dược sĩ', 'duocsi@phongkham.vn'],
  ['Quản trị', 'admin@phongkham.vn'],
];
const SHOW_DEMO =
  import.meta.env.VITE_DEMO_ACCOUNTS !== 'false' &&
  (import.meta.env.DEV ||
    import.meta.env.VITE_DEMO_ACCOUNTS === 'true' ||
    window.location.hostname === 'localhost' ||
    window.location.hostname === '127.0.0.1');

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-wrap">
      <div className="auth-hero">
        <div className="auth-top">
          <Brand size={42} />
          <div className="auth-address">
            <span>{CLINIC_ADDRESS}</span>
            <EnvironmentOutlined style={{ color: '#5eead4', fontSize: 16, marginTop: 2 }} />
          </div>
        </div>
        <div>
          <div className="auth-accent-bar" />
          <h1>
            Chăm sóc <span className="accent">tai, mũi, họng</span> cho cả gia đình bạn
          </h1>
        </div>
        <div className="auth-hours">
          <ClockCircleOutlined style={{ color: '#5eead4', fontSize: 18 }} />
          <span>
            Giờ mở cửa: <b>Thứ 2 – Thứ 7: 7:30 – 17:00</b>
          </span>
        </div>
      </div>
      <div className="auth-form">{children}</div>
    </div>
  );
}

export default function Login() {
  const { login } = useAuth();
  const nav = useNavigate();
  const [form] = Form.useForm();
  const [error, setError] = useState<string>();
  const [loading, setLoading] = useState(false);

  const submit = async (v: { email: string; password: string }) => {
    setLoading(true);
    setError(undefined);
    try {
      const user = await login(v.email, v.password);
      nav(homeFor(user), { replace: true });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      <Card style={{ width: '100%', maxWidth: 400 }} variant="borderless">
        <Typography.Title level={3} style={{ marginTop: 0 }}>
          Đăng nhập
        </Typography.Title>
        {error && <Alert type="error" showIcon message={error} style={{ marginBottom: 16 }} />}
        <Form form={form} layout="vertical" onFinish={submit} size="large">
          <Form.Item name="email" label="Email hoặc số điện thoại" rules={[{ required: true, message: 'Nhập email hoặc số điện thoại' }]}>
            <Input prefix={<UserOutlined />} autoComplete="username" />
          </Form.Item>
          <Form.Item name="password" label="Mật khẩu" rules={[{ required: true, message: 'Nhập mật khẩu' }]}>
            <Input.Password prefix={<LockOutlined />} autoComplete="current-password" />
          </Form.Item>
          <Button type="primary" htmlType="submit" block loading={loading}>
            Đăng nhập
          </Button>
        </Form>
        <div style={{ marginTop: 16, textAlign: 'center' }}>
          Chưa có tài khoản? <Link to="/dang-ky">Đăng ký</Link>
        </div>
        {SHOW_DEMO && (
          <div style={{ marginTop: 16 }}>
            <Typography.Text type="secondary" style={{ fontSize: 12, display: 'block', marginBottom: 6 }}>
              Tài khoản demo (localhost / phát triển):
            </Typography.Text>
            <Space wrap size={[6, 6]}>
              {DEMO.map(([label, email]) => (
                <Button key={email} size="small" onClick={() => form.setFieldsValue({ email, password: '123456' })}>
                  {label}
                </Button>
              ))}
            </Space>
          </div>
        )}
      </Card>
    </AuthShell>
  );
}
