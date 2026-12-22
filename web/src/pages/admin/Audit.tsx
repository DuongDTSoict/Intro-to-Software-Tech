import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, Button, Select, Spin, Table, Tag, Typography } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import { errorMessage, get } from '../../api';
import { fmtDateTime, money } from '../../format';
import { ROLE } from '../../labels';
import { PageHeader } from '../../components/AppLayout';

const FIELD: Record<string, string> = {
  patient: 'Bệnh nhân', email: 'Email', role: 'Vai trò', browser: 'Trình duyệt', status: 'Trạng thái', service: 'Dịch vụ',
  conclusion: 'Kết luận', reason: 'Lý do', amount: 'Số tiền', total: 'Tổng tiền', discount: 'Giảm giá', room: 'Phòng', roomId: 'Phòng (mã)',
  queueNo: 'Số thứ tự', priority: 'Ưu tiên', invoice: 'Hóa đơn', quantity: 'Số lượng', staff: 'Nhân viên', active: 'Đang hoạt động',
  visit: 'Lượt khám', source: 'Nguồn', items: 'Thuốc', txnRef: 'Mã giao dịch', file: 'Tệp', date: 'Ngày', slot: 'Giờ', minStock: 'Tồn tối thiểu', price: 'Giá',
  pulse: 'Mạch', temperature: 'Nhiệt độ', bloodPressure: 'Huyết áp', weight: 'Cân nặng', symptoms: 'Triệu chứng', icd10: 'Mã ICD-10',
  diagnosis: 'Chẩn đoán', advice: 'Lời dặn', locked: 'Đã khóa', addenda: 'Bổ sung', text: 'Nội dung', visitId: 'Lượt khám', updatedAt: 'Cập nhật lúc',
};

const parse = (s?: string | null): Record<string, unknown> | null => {
  if (!s) return null;
  try {
    const v = JSON.parse(s);
    return v && typeof v === 'object' && !Array.isArray(v) ? v : { 'Giá trị': v };
  } catch {
    return { 'Giá trị': s };
  }
};
/** Các trường là số tiền: hiện 90.000 đ thay vì 90000. */
const MONEY_KEYS = new Set(['price', 'importPrice', 'amount', 'total', 'discount', 'revenue']);
const show = (v: unknown): string =>
  v === undefined || v === null || v === '' ? '—' : Array.isArray(v) && v.length > 0 && v.every((x) => typeof x === 'string') ? v.join('\n') : typeof v === 'object' ? JSON.stringify(v) : v === true ? 'Có' : v === false ? 'Không' : String(v);

/** Chi tiết một dòng nhật ký: bảng trường | trước | sau, đọc được thay vì JSON thô. */
function Detail({ oldValue, newValue }: { oldValue?: string | null; newValue?: string | null }) {
  const a = parse(oldValue), b = parse(newValue);
  const keys = [...new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})])];
  const both = !!a && !!b;
  return (
    <Table
      size="small"
      pagination={false}
      rowKey="k"
      style={{ maxWidth: 900 }}
      dataSource={keys.map((k) => { const fix = (v: unknown) => (k === 'role' && typeof v === 'string' ? ROLE[v] ?? v : MONEY_KEYS.has(k) && typeof v === 'number' ? money(v) : v); return { k, before: fix(a?.[k]), after: fix(b?.[k]) }; })}
      columns={[
        { title: 'Thông tin', dataIndex: 'k', width: 160, render: (k: string) => FIELD[k] ?? k },
        ...(a ? [{ title: both ? 'Trước' : 'Giá trị', dataIndex: 'before', render: show }] : []),
        ...(b ? [{ title: both ? 'Sau' : 'Giá trị', dataIndex: 'after', render: (v: unknown) => <Typography.Text style={{ wordBreak: 'break-word', whiteSpace: 'pre-line' }}>{show(v)}</Typography.Text> }] : []),
      ]}
    />
  );
}

/** Nội dung bệnh án chỉ tải khi mở dòng; máy chủ ghi lại lần đọc này. */
function ClinicalDetail({ id }: { id: number }) {
  const [data, setData] = useState<{ oldValue?: string | null; newValue?: string | null }>();
  const [error, setError] = useState('');
  const asked = useRef(0);
  useEffect(() => {
    if (asked.current === id) return; // StrictMode chạy effect hai lần: không ghi hai lượt đọc
    asked.current = id;
    get(`/admin/audit/${id}`).then(setData).catch((e) => setError(errorMessage(e)));
  }, [id]);
  if (error) return <Alert type="error" showIcon title={error} />;
  if (!data) return <Spin size="small" />;
  return (
    <>
      <Typography.Paragraph type="secondary" style={{ marginBottom: 8 }}>Lần đọc này đã được ghi vào nhật ký.</Typography.Paragraph>
      <Detail oldValue={data.oldValue} newValue={data.newValue} />
    </>
  );
}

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
  ORDER_LAB: ['Chỉ định CLS', 'purple'],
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
  VNPAY_NEEDS_REFUND: ['VNPAY cần hoàn tiền', 'red'],
  VNPAY_REFUNDED: ['Đã hoàn tiền VNPAY', 'green'],
  DISCOUNT: ['Giảm giá', 'gold'],
  UPDATE_PURCHASE: ['Sửa đơn thuốc mua', 'gold'],
  RESCHEDULE: ['Đổi giờ hẹn', 'gold'],
  CHANGE_PASSWORD: ['Đổi mật khẩu', 'cyan'],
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
  Specialty: 'Chuyên khoa',
  Room: 'Phòng',
  WorkSchedule: 'Lịch làm việc',
};

/** HT2 Nhật ký truy cập: ai đã xem hoặc sửa hồ sơ nào, lúc nào. */
/** ::1 / 127.0.0.1 là chính máy chủ (mở web ngay trên máy chạy phòng khám). */
const showIp = (ip: string | null | undefined) => (!ip ? '—' : ip === '::1' || ip === '127.0.0.1' ? 'Máy chủ (localhost)' : ip);

export default function Audit() {
  const [entity, setEntity] = useState<string>();
  const [action, setAction] = useState<string>();
  const [rows, setRows] = useState<any[]>();
  const reqRef = useRef(0);
  const load = useCallback(() => {
    const req = ++reqRef.current;
    setRows(undefined);
    get('/admin/audit', { entity, action })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch(() => { if (req === reqRef.current) setRows([]); });
  }, [entity, action]);
  useEffect(() => {
    load();
  }, [load]);

  const exportCsv = () => {
    const esc = (v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const lines = [['Thời điểm', 'Tài khoản', 'Vai trò', 'Hành động', 'Đối tượng', 'Mã', 'IP'], ...(rows ?? []).map((r) => [fmtDateTime(r.createdAt), r.account?.email, ROLE[r.account?.role] ?? '', ACTION[r.action]?.[0] ?? r.action, ENTITY[r.entity] ?? r.entity, r.entityId, showIp(r.ip)])];
    const a = document.createElement('a');
    const url = URL.createObjectURL(new Blob(['\uFEFF' + lines.map((l) => l.map(esc).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
    a.href = url;
    a.download = 'nhat-ky-truy-cap.csv';
    a.click();
    URL.revokeObjectURL(url);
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
          rowExpandable: (r) => !!(r.clinical || r.oldValue || r.newValue),
          expandedRowRender: (r) => (r.clinical ? <ClinicalDetail id={r.id} /> : <Detail oldValue={r.oldValue} newValue={r.newValue} />),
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
