import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App, Button, Card, Checkbox, DatePicker, Empty, Form, Modal, Popconfirm, Select, Space, Table, Tag, TimePicker, Typography } from 'antd';
import { LeftOutlined, PlusOutlined, RightOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { del, errorMessage, get, post } from '../../api';
import { PageHeader } from '../../components/AppLayout';
import { DATE_FORMATS } from '../../components/DateInput';

const WEEKDAYS = [
  { value: 1, label: 'T2' },
  { value: 2, label: 'T3' },
  { value: 3, label: 'T4' },
  { value: 4, label: 'T5' },
  { value: 5, label: 'T6' },
  { value: 6, label: 'T7' },
  { value: 0, label: 'CN' },
];

/** QT2 Quản lý phòng và lịch làm việc: khung giờ đặt lịch sinh ra từ lịch này. */
export default function Schedules() {
  const { message } = App.useApp();
  const [weekStart, setWeekStart] = useState<Dayjs>(dayjs().startOf('week'));
  const [rows, setRows] = useState<any[]>();
  const [staff, setStaff] = useState<any[]>([]);
  const [rooms, setRooms] = useState<any[]>([]);
  const [open, setOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [removingId, setRemovingId] = useState<number | null>(null);
  const [form] = Form.useForm();
  const reqRef = useRef(0);

  const days = useMemo(() => Array.from({ length: 7 }, (_, i) => weekStart.add(i, 'day')), [weekStart]);
  const load = useCallback(() => {
    const req = ++reqRef.current;
    get('/admin/schedules', { from: weekStart.format('YYYY-MM-DD'), to: weekStart.add(6, 'day').format('YYYY-MM-DD') })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
  }, [weekStart, message]);
  useEffect(() => {
    load();
  }, [load]);
  useEffect(() => {
    get('/admin/staff').then((s) => setStaff(s.filter((x: any) => x.account.role === 'DOCTOR' && x.active))).catch(() => setStaff([]));
    get('/catalog/rooms').then(setRooms).catch(() => setRooms([]));
  }, []);

  const doctors = useMemo(() => {
    const m = new Map<number, any>();
    rows?.forEach((r) => m.set(r.staffId, { id: r.staffId, ...r.staff }));
    return [...m.values()].sort((a, b) => a.fullName.localeCompare(b.fullName));
  }, [rows]);

  const save = async () => {
    let v: any;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    setSaving(true);
    try {
      const r = await post('/admin/schedules', {
        staffId: v.staffId,
        roomId: v.roomId,
        from: v.range[0].format('YYYY-MM-DD'),
        to: v.range[1].format('YYYY-MM-DD'),
        weekdays: v.weekdays,
        startTime: v.time[0].format('HH:mm'),
        endTime: v.time[1].format('HH:mm'),
      });
      message.success(`Đã tạo ${r.created} ca${r.conflicts.length ? `; bỏ qua ${r.conflicts.length} ngày bị trùng ca/phòng` : ''}`);
      setOpen(false);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const remove = async (id: number) => {
    if (removingId !== null) return;
    setRemovingId(id);
    try {
      await del(`/admin/schedules/${id}`);
      message.success('Đã xóa ca. Lịch hẹn bị ảnh hưởng xuất hiện ở mục "Cần đổi lịch" của lễ tân.');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setRemovingId(null);
    }
  };

  return (
    <>
      <PageHeader
        title="Lịch làm việc"
        extra={
          <>
            <Space.Compact>
              <Button icon={<LeftOutlined />} onClick={() => setWeekStart((w) => w.subtract(7, 'day'))} />
              <Button onClick={() => setWeekStart(dayjs().startOf('week'))}>
                {weekStart.format('DD/MM')} – {weekStart.add(6, 'day').format('DD/MM/YYYY')}
              </Button>
              <Button icon={<RightOutlined />} onClick={() => setWeekStart((w) => w.add(7, 'day'))} />
            </Space.Compact>
            <Button
              type="primary"
              icon={<PlusOutlined />}
              onClick={() => {
                form.resetFields();
                form.setFieldsValue({ range: [weekStart, weekStart.add(6, 'day')], weekdays: [1, 2, 3, 4, 5, 6], time: [dayjs('07:30', 'HH:mm'), dayjs('11:30', 'HH:mm')] });
                setOpen(true);
              }}
            >
              Xếp ca
            </Button>
          </>
        }
      />
      <Card size="small">
        {rows && doctors.length === 0 ? (
          <Empty description="Tuần này chưa có ca nào" />
        ) : (
          <Table
            rowKey="id"
            size="small"
            loading={!rows}
            dataSource={doctors}
            pagination={false}
            scroll={{ x: 1000 }}
            columns={[
              { title: 'Bác sĩ', fixed: 'left', width: 180, render: (_, d) => <><b>{d.fullName}</b><div className="muted">{d.specialty?.name}</div></> },
              ...days.map((day) => ({
                title: <span style={{ textTransform: 'capitalize' }}>{day.format('dd DD/MM')}</span>,
                render: (_: any, d: any) => (
                  <Space orientation="vertical" size={2}>
                    {rows!
                      .filter((r) => r.staffId === d.id && r.date.slice(0, 10) === day.format('YYYY-MM-DD'))
                      .map((r) => (
                        <Popconfirm key={r.id} title="Xóa ca này?" onConfirm={() => remove(r.id)} disabled={removingId !== null}>
                          <Tag color="cyan" style={{ cursor: removingId === r.id ? 'wait' : 'pointer', margin: 0, opacity: removingId === r.id ? 0.5 : 1 }}>
                            {r.startTime}–{r.endTime} · {r.room.code}
                          </Tag>
                        </Popconfirm>
                      ))}
                  </Space>
                ),
              })),
            ]}
          />
        )}
        <Typography.Paragraph type="secondary" style={{ marginTop: 12, marginBottom: 0 }}>
          Bấm vào một ca để xóa. Bệnh nhân chỉ đặt được khung giờ 15 phút nằm trong ca làm việc.
        </Typography.Paragraph>
      </Card>
      <Modal open={open} title="Xếp ca làm việc" okText="Tạo ca" onOk={save} confirmLoading={saving} onCancel={() => setOpen(false)} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item name="staffId" label="Bác sĩ" rules={[{ required: true }]}>
            <Select showSearch optionFilterProp="label" options={staff.map((s) => ({ value: s.id, label: `${s.fullName} · ${s.specialty?.name ?? ''}` }))} />
          </Form.Item>
          <Form.Item name="roomId" label="Phòng" rules={[{ required: true }]}>
            <Select options={rooms.filter((r) => r.status === 'ACTIVE').map((r) => ({ value: r.id, label: `${r.code} · ${r.specialty.name}` }))} />
          </Form.Item>
          <Form.Item name="range" label="Từ ngày – đến ngày" rules={[{ required: true }]}>
            <DatePicker.RangePicker format={DATE_FORMATS} style={{ width: '100%' }} />
          </Form.Item>
          <Form.Item name="weekdays" label="Các thứ trong tuần" rules={[{ required: true, type: 'array', min: 1, message: 'Chọn ít nhất một thứ trong tuần' }]}>
            <Checkbox.Group options={WEEKDAYS} />
          </Form.Item>
          <Form.Item name="time" label="Giờ làm" rules={[{ required: true }]}>
            <TimePicker.RangePicker format={['HH:mm', 'H:mm', 'HHmm']} minuteStep={15} style={{ width: '100%' }} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
