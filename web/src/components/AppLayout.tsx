import { ReactNode, useMemo, useState } from 'react';
import { Link, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { Avatar, Button, Dropdown, Grid, Layout, Menu, Typography } from 'antd';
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
import type { AuthUser } from '../api';
import { CLINIC_NAME } from '../clinic';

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
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const { pathname } = useLocation();
  const screens = Grid.useBreakpoint();
  const mobile = !screens.lg;
  const [collapsed, setCollapsed] = useState(true);
  const items = useMemo(() => (user ? menuFor(user) : []), [user]);
  if (!user) return null;

  // Mục đang chọn: đường dẫn dài nhất khớp với trang hiện tại.
  const selected = [...items].sort((a, b) => b.to.length - a.to.length).find((i) => pathname === i.to || pathname.startsWith(i.to + '/'))?.to;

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
        <div className="brand">
          <span className="brand-mark">
            <svg width="16" height="16" viewBox="0 0 32 32">
              <path d="M12 4h8v8h8v8h-8v8h-8v-8H4v-8h8z" fill="white" />
            </svg>
          </span>
          {CLINIC_NAME}
        </div>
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
                { type: 'divider' },
                { key: 'logout', icon: <LogoutOutlined />, label: 'Đăng xuất', onClick: () => { logout(); nav('/dang-nhap'); } },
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
