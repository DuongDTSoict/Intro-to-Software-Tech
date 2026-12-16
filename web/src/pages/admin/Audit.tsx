import { useCallback, useEffect, useState } from 'react';
import { Button, Select, Space, Table, Tag, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { get } from '../../api';
import { fmtDateTime } from '../../format';
import { ROLE } from '../../labels';
import { PageHeader } from '../../components/AppLayout';

const ACTION: Record<string, [string, string]> = {
  VIEW: ['Xem', 'blue'],
  CREATE: ['Tạo', 'green'],
  UPDATE: ['Sửa', 'gold'],
  CANCEL: ['Hủy', 'default'],
  LOGIN: ['Đăng nhập', 'cyan'],
  PAY: ['Thu tiền', 'green'],
  REFUND: ['Hoàn tiền', 'red'],
  DISPENSE: ['Phát thuốc', 'cyan'],
  PRESCRIBE: ['Kê đơn', 'purple'],
  LAB_RESULT: ['Trả kết quả', 'purple'],
  CHECK_IN: ['Tiếp nhận', 'geekblue'],
  FINISH: ['Kết thúc khám', 'geekblue'],
  ADDENDUM: ['Bổ sung bệnh án', 'orange'],
  LOCK: ['Khóa', 'red'],
  UNLOCK: ['Mở khóa', 'green'],
  IMPORT: ['Nhập kho', 'green'],
  ADJUST: ['Kiểm kê', 'gold'],
  DISPOSE: ['Hủy lô', 'red'],
  DELETE: ['Xóa', 'red'],
  CHANGE_ROOM: ['Đổi phòng', 'gold'],
  VNPAY_CREATE: ['Tạo link VNPAY', 'blue'],
  VNPAY_PAID: ['VNPAY xác nhận', 'green'],
};
const ENTITY: Record<string, string> = {
  MedicalRecord: 'Bệnh án',
  MedicalHistory: 'Lịch sử khám',
  Patient: 'Hồ sơ bệnh nhân',
  Appointment: 'Lịch hẹn',
  Visit: 'Lượt khám',
  Invoice: 'Hóa đơn',
  Prescription: 'Đơn thuốc',
  LabOrder: 'Chỉ định CLS',
  LabFile: 'Tệp kết quả',
  Account: 'Tài khoản',
  Staff: 'Nhân sự',
  Batch: 'Lô thuốc',
  Medicine: 'Thuốc',
  Service: 'Dịch vụ',
  WorkSchedule: 'Lịch làm việc',
};

/** HT2 Nhật ký truy cập: ai đã xem hoặc sửa hồ sơ nào, lúc nào. */
/** ::1 / 127.0.0.1 là chính máy chủ (mở web ngay trên máy chạy phòng khám). */
const showIp = (ip: string | null | undefined) => (!ip ? '—' : ip === '::1' || ip === '127.0.0.1' ? 'Máy chủ (localhost)' : ip);

export default function Audit() {
  const [entity, setEntity] = useState<string>();
  const [action, setAction] = useState<string>();
  const [rows, setRows] = useState<any[]>();
  const load = useCallback(() => {
    setRows(undefined);
    get('/admin/audit', { entity, action }).then(setRows);
  }, [entity, action]);
  useEffect(() => {
    load();
  }, [load]);

  const exportCsv = () => {
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Thời điểm', 'Tài khoản', 'Vai trò', 'Hành động', 'Đối tượng', 'Mã', 'IP'], ...(rows ?? []).map((r) => [fmtDateTime(r.createdAt), r.account?.email, ROLE[r.account?.role] ?? '', ACTION[r.action]?.[0] ?? r.action, ENTITY[r.entity] ?? r.entity, r.entityId, showIp(r.ip)])];
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob(['﻿' + lines.map((l) => l.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.download = 'nhat-ky-truy-cap.csv';
    a.click();
  };

  return (
    <>
      <PageHeader
        title="Nhật ký truy cập"
        extra={
          <>
            <Select allowClear placeholder="Đối tượng" style={{ width: 180 }} value={entity} onChange={setEntity} options={Object.entries(ENTITY).map(([value, label]) => ({ value, label }))} />
            <Select allowClear placeholder="Hành động" style={{ width: 160 }} value={action} onChange={setAction} options={Object.entries(ACTION).map(([value, [label]]) => ({ value, label }))} />
            <Button icon={<DownloadOutlined />} onClick={exportCsv}>Xuất CSV</Button>
          </>
        }
      />
      <Table
        rowKey="id"
        size="small"
        loading={!rows}
        dataSource={rows}
        scroll={{ x: 900 }}
        pagination={{ pageSize: 25 }}
        expandable={{
          rowExpandable: (r) => !!(r.oldValue || r.newValue),
          expandedRowRender: (r) => (
            <Space direction="vertical" style={{ width: '100%' }}>
              {r.oldValue && <Typography.Text code style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>Trước: {r.oldValue}</Typography.Text>}
              {r.newValue && <Typography.Text code style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all' }}>Sau: {r.newValue}</Typography.Text>}
            </Space>
          ),
        }}
        columns={[
          { title: 'Thời điểm', render: (_, r) => fmtDateTime(r.createdAt), width: 150 },
          { title: 'Tài khoản', render: (_, r) => <>{r.account?.email}<div className="muted">{ROLE[r.account?.role]}</div></> },
          { title: 'Hành động', render: (_, r) => <Tag color={ACTION[r.action]?.[1]}>{ACTION[r.action]?.[0] ?? r.action}</Tag> },
          { title: 'Đối tượng', render: (_, r) => `${ENTITY[r.entity] ?? r.entity}${r.entityId ? ' #' + r.entityId : ''}` },
          { title: 'IP', dataIndex: 'ip', render: (ip: string | null) => showIp(ip) },
        ]}
      />
    </>
  );
}
