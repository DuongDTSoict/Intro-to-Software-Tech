import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Modal, Select, Space, Table, Tag } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { errorMessage, get } from '../../api';
import { fmtDateTime } from '../../format';
import { PageHeader } from '../../components/AppLayout';

const KIND: Record<string, [string, string]> = {
  OTP: ['Mã xác thực', 'purple'],
  BOOKED: ['Đặt lịch', 'green'],
  RESCHEDULED: ['Đổi lịch', 'gold'],
  CANCELLED: ['Hủy lịch', 'default'],
  REMINDER: ['Nhắc lịch', 'blue'],
};
const STATUS: Record<string, [string, string]> = {
  SENT: ['Đã gửi', 'green'],
  LOGGED: ['Chưa gửi (chưa cấu hình email)', 'default'],
  FAILED: ['Gửi lỗi', 'red'],
};

/** HT1 Thông báo email: mọi thư hệ thống gửi (hoặc chỉ ghi lại khi chưa cấu hình SMTP). */
export default function Emails() {
  const { message } = App.useApp();
  const [kind, setKind] = useState<string>();
  const [rows, setRows] = useState<any[]>();
  const [view, setView] = useState<any>(null);
  const reqRef = useRef(0);
  const load = useCallback(() => {
    const req = ++reqRef.current;
    setRows(undefined);
    get('/admin/emails', { kind })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
  }, [kind, message]);
  useEffect(() => {
    load();
  }, [load]);

  const onlyLogged = rows && rows.length > 0 && rows.every((r) => r.status === 'LOGGED');
  return (
    <>
      <PageHeader
        title="Email hệ thống"
        extra={
          <Space>
            <Select allowClear placeholder="Loại thư" style={{ width: 160 }} value={kind} onChange={setKind} options={Object.entries(KIND).map(([value, [label]]) => ({ value, label }))} />
            <Button icon={<ReloadOutlined />} onClick={load} />
          </Space>
        }
      />
      {onlyLogged && (
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 16 }}
          title="Máy chủ chưa cấu hình SMTP"
          description="Thư được ghi vào đây thay vì gửi đi. Điền SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS trong server/.env rồi khởi động lại để gửi thật."
        />
      )}
      <Table
        rowKey="id"
        size="small"
        loading={!rows}
        dataSource={rows ?? []}
        pagination={{ pageSize: 20 }}
        scroll={{ x: 860 }}
        onRow={(r) => ({ onClick: () => setView(r), style: { cursor: 'pointer' } })}
        columns={[
          { title: 'Thời gian', dataIndex: 'createdAt', width: 150, render: (v: string) => fmtDateTime(v) },
          { title: 'Loại', dataIndex: 'kind', width: 120, render: (v: string) => <Tag color={KIND[v]?.[1]}>{KIND[v]?.[0] ?? v}</Tag> },
          { title: 'Người nhận', dataIndex: 'to', width: 220 },
          { title: 'Tiêu đề', dataIndex: 'subject', render: (v: string, r: any) => (r.kind === 'OTP' ? 'Mã xác thực đăng ký: ••••••' : v) },
          { title: 'Trạng thái', dataIndex: 'status', width: 140, render: (v: string, r: any) => <Tag color={STATUS[v]?.[1]} title={r.error ?? ''}>{STATUS[v]?.[0] ?? v}</Tag> },
        ]}
      />
      <Modal open={!!view} onCancel={() => setView(null)} footer={null} width={640} title={view?.kind === 'OTP' ? 'Mã xác thực đăng ký' : view?.subject}>
        {view && (
          <>
            <p style={{ color: '#64748b' }}>Tới: {view.to} · {fmtDateTime(view.createdAt)}</p>
            {view.error && <Alert type="error" showIcon title={view.error} style={{ marginBottom: 12 }} />}
            {view.kind === 'OTP' ? (
              <Alert type="warning" showIcon title="Nội dung thư mã xác thực được ẩn để bảo mật." />
            ) : (
              <iframe title="email" sandbox="" srcDoc={view.body} style={{ width: '100%', height: 420, border: '1px solid #e2e8f0', borderRadius: 6 }} />
            )}
          </>
        )}
      </Modal>
    </>
  );
}
