import { ReactNode, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { App, Avatar, Button, Dropdown, Form, Grid, Input, Layout, Menu, Modal, Typography } from 'antd';
import {
  AuditOutlined,
  MailOutlined,
  BarChartOutlined,
  CalendarOutlined,
  DollarOutlined,
  ExperimentOutlined,
  FileSearchOutlined,
  HistoryOutlined,
  HomeOutlined,
  IdcardOutlined,
  KeyOutlined,
  LogoutOutlined,
  MedicineBoxOutlined,
  MenuOutlined,
  OrderedListOutlined,
  ScheduleOutlined,
  SettingOutlined,
  ShopOutlined,
  TeamOutlined,
  UserOutlined,
} from '@ant-design/icons';
import { useAuth } from '../auth';
import { ROLE } from '../labels';
import { errorMessage, post, session, type AuthUser, type Session } from '../api';
import Brand from './Brand';

interface Item {
  to: string;
  label: string;
  icon: ReactNode;
}

function menuFor(user: AuthUser): Item[] {
  switch (user.role) {
    case 'PATIENT':
      return [
        { to: '/benh-nhan', label: 'Trang chủ', icon: <HomeOutlined /> },
        { to: '/benh-nhan/dat-lich', label: 'Đặt lịch khám', icon: <CalendarOutlined /> },
        { to: '/benh-nhan/lich-hen', label: 'Lịch hẹn của tôi', icon: <ScheduleOutlined /> },
        { to: '/benh-nhan/lich-su', label: 'Lịch sử khám', icon: <HistoryOutlined /> },
        { to: '/benh-nhan/bang-gia', label: 'Bảng giá', icon: <DollarOutlined /> },
      ];
    case 'RECEPTIONIST':
      return [
        { to: '/le-tan/tiep-nhan', label: 'Tiếp nhận & hàng đợi', icon: <OrderedListOutlined /> },
        { to: '/le-tan/lich-hen', label: 'Lịch hẹn', icon: <CalendarOutlined /> },
        { to: '/le-tan/benh-nhan', label: 'Hồ sơ bệnh nhân', icon: <TeamOutlined /> },
        { to: '/le-tan/thu-tien', label: 'Thu tiền', icon: <DollarOutlined /> },
      ];
    case 'DOCTOR':
      return user.doctorType === 'LAB'
        ? [{ to: '/bac-si/can-lam-sang', label: 'Phiếu cận lâm sàng', icon: <ExperimentOutlined /> }]
        : [
            { to: '/bac-si/hang-doi', label: 'Danh sách chờ', icon: <OrderedListOutlined /> },
            { to: '/bac-si/ton-kho', label: 'Tồn kho thuốc', icon: <MedicineBoxOutlined /> },
          ];
    case 'PHARMACIST':
      return [
        { to: '/duoc-si/phat-thuoc', label: 'Phát thuốc', icon: <MedicineBoxOutlined /> },
        { to: '/duoc-si/kho', label: 'Kho thuốc', icon: <ShopOutlined /> },
      ];
    case 'ADMIN':
      return [
        { to: '/quan-tri', label: 'Báo cáo', icon: <BarChartOutlined /> },
        { to: '/quan-tri/nhan-su', label: 'Nhân sự', icon: <TeamOutlined /> },
        { to: '/quan-tri/lich-lam-viec', label: 'Lịch làm việc', icon: <ScheduleOutlined /> },
        { to: '/quan-tri/danh-muc', label: 'Danh mục & giá', icon: <SettingOutlined /> },
        { to: '/quan-tri/hoa-don', label: 'Hóa đơn, hoàn tiền', icon: <DollarOutlined /> },
        { to: '/quan-tri/kho', label: 'Tồn kho', icon: <ShopOutlined /> },
        { to: '/quan-tri/nhat-ky', label: 'Nhật ký truy cập', icon: <AuditOutlined /> },
        { to: '/quan-tri/email', label: 'Email hệ thống', icon: <MailOutlined /> },
        { to: '/le-tan/benh-nhan', label: 'Hồ sơ bệnh nhân', icon: <FileSearchOutlined /> },
      ];
  }
}

export default function AppLayout() {
  const { message } = App.useApp();
  const { user, logout, idleCountdown, staySignedIn } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const screens = Grid.useBreakpoint();
  const mobile = !screens.lg;
  const [collapsed, setCollapsed] = useState(true);
  const [pwOpen, setPwOpen] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwForm] = Form.useForm();
  const items = useMemo(() => (user ? menuFor(user) : []), [user]);
  if (!user) return null;

  const changePw = async () => {
    let v: any;
    try {
      v = await pwForm.validateFields();
    } catch {
      return;
    }
    setPwSaving(true);
    try {
      const res = await post<Session | { ok: true }>('/auth/change-password', { oldPassword: v.oldPassword, newPassword: v.newPassword });
      if (res && 'accessToken' in res && res.accessToken) session.set(res);
      message.success('Đã đổi mật khẩu');
      setPwOpen(false);
      pwForm.resetFields();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setPwSaving(false);
    }
  };

  const fmtCountdown = (sec: number) => `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;

  // Mục đang chọn: đúng trang hiện tại; màn hình khám thuộc mục "Danh sách chờ". Trang không có trong menu (Hồ sơ) thì không tô mục nào.
  const selected = items.find((i) => i.to === (pathname.startsWith('/bac-si/kham/') ? '/bac-si/hang-doi' : pathname))?.to;

  return (
    <Layout style={{ minHeight: '100vh' }}>
      <Layout.Sider
        className="no-print app-sider"
        width={236}
        breakpoint="lg"
        collapsedWidth={0}
        collapsed={mobile ? collapsed : false}
        onCollapse={setCollapsed}
        trigger={null}
        style={mobile ? { position: 'fixed', zIndex: 20, height: '100vh' } : { position: 'sticky', top: 0, height: '100vh' }}
      >
        <Brand onClick={() => mobile && setCollapsed(true)} />
        <Menu
          theme="dark"
          mode="inline"
          selectedKeys={selected ? [selected] : []}
          items={items.map((i) => ({ key: i.to, icon: i.icon, label: <Link to={i.to}>{i.label}</Link> }))}
          onClick={() => mobile && setCollapsed(true)}
        />
      </Layout.Sider>
      {mobile && !collapsed && <div onClick={() => setCollapsed(true)} style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.35)', zIndex: 15 }} />}
      <Layout>
        <Layout.Header className="no-print" style={{ padding: '0 16px', display: 'flex', alignItems: 'center', gap: 12, borderBottom: '1px solid #eef0f2', position: 'sticky', top: 0, zIndex: 10 }}>
          {mobile && <Button type="text" icon={<MenuOutlined />} onClick={() => setCollapsed(false)} />}
          <div style={{ flex: 1 }} />
          <Dropdown
            menu={{
              items: [
                // Bệnh nhân: mục "Hồ sơ" (hồ sơ của tôi và người thân) nằm trong menu tài khoản.
                user.role === 'PATIENT'
                  ? { key: 'profile', icon: <IdcardOutlined />, label: 'Hồ sơ', onClick: () => nav('/benh-nhan/ho-so') }
                  : { key: 'role', label: ROLE[user.role] + (user.doctorType === 'LAB' ? ' cận lâm sàng' : ''), disabled: true },
                { key: 'password', icon: <KeyOutlined />, label: 'Đổi mật khẩu', onClick: () => { pwForm.resetFields(); setPwOpen(true); } },
                { type: 'divider' },
                { key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', onClick: () => { logout(); nav('/gioi-thieu'); } },
              ],
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
              <Avatar style={{ background: '#0f766e' }} icon={<UserOutlined />} />
              {!mobile && (
                <div style={{ lineHeight: 1.2 }}>
                  <Typography.Text strong>{user.name}</Typography.Text>
                  <br />
                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                    {ROLE[user.role]}
                  </Typography.Text>
                </div>
              )}
            </div>
          </Dropdown>
        </Layout.Header>
        <Layout.Content style={{ padding: mobile ? 12 : 24, maxWidth: 1400, width: '100%', margin: '0 auto' }}>
          <Outlet />
        </Layout.Content>
      </Layout>
      <Modal
        open={pwOpen}
        title="Đổi mật khẩu"
        okText="Đổi"
        confirmLoading={pwSaving}
        onOk={changePw}
        onCancel={() => { setPwOpen(false); pwForm.resetFields(); }}
        destroyOnHidden
      >
        <Form form={pwForm} layout="vertical">
          <Form.Item name="oldPassword" label="Mật khẩu hiện tại" rules={[{ required: true, message: 'Nhập mật khẩu hiện tại' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="newPassword" label="Mật khẩu mới" rules={[{ required: true, min: 6, message: 'Tối thiểu 6 ký tự' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="Xác nhận mật khẩu mới"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: 'Nhập lại mật khẩu mới' },
              ({ getFieldValue }) => ({
                validator(_, val) {
                  if (!val || getFieldValue('newPassword') === val) return Promise.resolve();
                  return Promise.reject(new Error('Mật khẩu xác nhận không khớp'));
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={idleCountdown !== null}
        title="Phiên làm việc sắp hết hạn"
        okText="Tiếp tục làm việc"
        cancelText="Đăng xuất ngay"
        closable={false}
        onOk={staySignedIn}
        onCancel={() => { logout(); nav('/dang-nhap'); }}
      >
        <Typography.Paragraph style={{ marginBottom: 0 }}>
          Bạn không thao tác trong thời gian dài. Hệ thống sẽ tự đăng xuất sau{' '}
          <Typography.Text strong type="danger">{idleCountdown !== null ? fmtCountdown(idleCountdown) : '00:00'}</Typography.Text>{' '}
          để bảo mật tài khoản.
        </Typography.Paragraph>
      </Modal>
    </Layout>
  );
}

export function PageHeader({ title, extra }: { title: ReactNode; extra?: ReactNode }) {
  return (
    <div className="page-header">
      <h2>{title}</h2>
      {extra && <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>{extra}</div>}
    </div>
  );
}
