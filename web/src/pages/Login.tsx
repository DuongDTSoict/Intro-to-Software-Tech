import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Divider, Form, Input, Space, Typography } from 'antd';
import { ClockCircleOutlined, EnvironmentOutlined, LockOutlined, UserOutlined } from '@ant-design/icons';
import { homeFor, useAuth } from '../auth';
import { errorMessage } from '../api';
import { CLINIC_ADDRESS, CLINIC_NAME } from '../clinic';

const DEMO = [
  ['Bệnh nhân', 'benhnhan@phongkham.vn'],
  ['Lễ tân', 'letan@phongkham.vn'],
  ['Bác sĩ khám', 'bs.an@phongkham.vn'],
  ['Bác sĩ CLS', 'bs.xn@phongkham.vn'],
  ['Dược sĩ', 'duocsi@phongkham.vn'],
  ['Quản trị', 'admin@phongkham.vn'],
];

export function AuthShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="auth-wrap">
      <div className="auth-hero">
        <div className="auth-top">
          <div className="brand" style={{ padding: 0, fontSize: 18 }}>
            <span className="brand-mark">
              <svg width="16" height="16" viewBox="0 0 32 32">
                <path d="M12 4h8v8h8v8h-8v8h-8v-8H4v-8h8z" fill="white" />
              </svg>
            </span>
            {CLINIC_NAME}
          </div>
          <div className="auth-address">
            <span>{CLINIC_ADDRESS}</span>
            <EnvironmentOutlined style={{ color: '#5eead4', fontSize: 16, marginTop: 2 }} />
          </div>
        </div>
        <div>
          <div className="auth-accent-bar" />
          <h1>
            Sức khỏe của bạn là <span className="accent">trọng trách</span> của chúng tôi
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
        <Divider plain style={{ fontSize: 12 }}>
          Tài khoản dùng thử · mật khẩu 123456
        </Divider>
        <Space wrap size={[6, 6]}>
          {DEMO.map(([label, email]) => (
            <Button key={email} size="small" onClick={() => form.setFieldsValue({ email, password: '123456' })}>
              {label}
            </Button>
          ))}
        </Space>
      </Card>
    </AuthShell>
  );
}
