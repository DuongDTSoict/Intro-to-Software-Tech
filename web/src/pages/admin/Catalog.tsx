import { useCallback, useEffect, useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Popover, Select, Switch, Table, Tabs, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { errorMessage, get, post, put } from '../../api';
import { fmtDate, money } from '../../format';
import { SERVICE_TYPE } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import MoneyInput, { CountInput } from '../../components/MoneyInput';

type Kind = 'service' | 'medicine' | 'room' | 'specialty';
const URL: Record<Kind, string> = { service: '/admin/services', medicine: '/admin/medicines', room: '/admin/rooms', specialty: '/admin/specialties' };

/** QT3 Thuốc, vật tư · QT4 Dịch vụ và giá (lưu lịch sử giá) · Phòng, chuyên khoa. */
export default function Catalog() {
  const { message } = App.useApp();
  const [services, setServices] = useState<any[]>();
  const [medicines, setMedicines] = useState<any[]>();
  const [rooms, setRooms] = useState<any[]>([]);
  const [specialties, setSpecialties] = useState<any[]>([]);
  const [editing, setEditing] = useState<{ kind: Kind; row: any } | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingKey, setTogglingKey] = useState<string>('');
  const [form] = Form.useForm();

  const load = useCallback(() => {
    get('/admin/services').then(setServices).catch((e) => { message.error(errorMessage(e)); setServices([]); });
    get('/admin/medicines').then(setMedicines).catch((e) => { message.error(errorMessage(e)); setMedicines([]); });
    get('/catalog/rooms').then(setRooms).catch(() => setRooms([]));
    get('/catalog/specialties').then(setSpecialties).catch(() => setSpecialties([]));
  }, [message]);
  useEffect(() => {
    load();
  }, [load]);

  const open = (kind: Kind, row: any = {}) => {
    setEditing({ kind, row });
    form.resetFields();
    form.setFieldsValue(row);
  };
  const save = async () => {
    let v: any;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    // Gửi null rõ ràng cho các trường allowClear để backend thực sự xóa giá trị cũ.
    if (editing!.kind === 'medicine') Object.assign(v, { doseUnit: v.doseUnit || null, dosesPerUnit: v.doseUnit ? v.dosesPerUnit : null });
    if (editing!.kind === 'service') Object.assign(v, { specialtyId: v.specialtyId ?? null, roomId: v.roomId ?? null });
    setSaving(true);
    try {
      if (editing!.row.id) await put(`${URL[editing!.kind]}/${editing!.row.id}`, v);
      else await post(URL[editing!.kind], v);
      message.success('Đã lưu');
      setEditing(null);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const toggle = async (kind: Kind, row: any, active: boolean) => {
    const key = `${kind}-${row.id}`;
    if (togglingKey) return;
    setTogglingKey(key);
    try {
      await put(`${URL[kind]}/${row.id}`, kind === 'room' ? { status: active ? 'ACTIVE' : 'INACTIVE' } : { active });
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setTogglingKey('');
    }
  };

  const activeCol = (kind: Kind) => ({
    title: 'Đang dùng',
    width: 100,
    render: (_: any, r: any) => (
      <Switch
        size="small"
        loading={togglingKey === `${kind}-${r.id}`}
        disabled={!!togglingKey}
        checked={kind === 'room' ? r.status === 'ACTIVE' : r.active}
        onChange={(c) => toggle(kind, r, c)}
      />
    ),
  });
  const editCol = (kind: Kind) => ({ title: '', width: 60, render: (_: any, r: any) => <Button size="small" type="link" onClick={() => open(kind, r)}>Sửa</Button> });

  const k = editing?.kind;
  return (
    <>
      <PageHeader title="Danh mục & giá" />
      <Tabs
        items={[
          {
            key: 'service',
            label: 'Dịch vụ',
            children: (
              <>
                <Button type="primary" icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => open('service', { type: 'LAB' })}>Thêm dịch vụ</Button>
                <Table
                  rowKey="id"
                  size="small"
                  loading={!services}
                  dataSource={services}
                  scroll={{ x: 800 }}
                  columns={[
                    { title: 'Dịch vụ', dataIndex: 'name' },
                    { title: 'Loại', dataIndex: 'type', render: (t) => SERVICE_TYPE[t] },
                    { title: 'Chuyên khoa', render: (_, s) => s.specialty?.name },
                    { title: 'Phòng thực hiện', render: (_, s) => s.room?.code ?? '—' },
                    {
                      title: 'Giá',
                      align: 'right',
                      render: (_, s) => {
                        let hist: any[] = [];
                        try {
                          const parsed = JSON.parse(s.priceHistory ?? '[]');
                          hist = Array.isArray(parsed) ? parsed : [];
                        } catch {
                          hist = [];
                        }
                        return (
                          <Popover title="Lịch sử giá" content={hist.map((h: any, i: number) => <div key={i}>{fmtDate(h.from)}: {money(h.price)}</div>)}>
                            <span style={{ borderBottom: '1px dashed #999', cursor: 'help' }}>{money(s.price)}</span>
                          </Popover>
                        );
                      },
                    },
                    activeCol('service'),
                    editCol('service'),
                  ]}
                />
              </>
            ),
          },
          {
            key: 'medicine',
            label: 'Thuốc, vật tư',
            children: (
              <>
                <Button type="primary" icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => open('medicine', { unit: 'viên' })}>Thêm thuốc</Button>
                <Table
                  rowKey="id"
                  size="small"
                  loading={!medicines}
                  dataSource={medicines}
                  scroll={{ x: 800 }}
                  columns={[
                    { title: 'Tên', render: (_, m) => <b>{m.name} {m.strength}</b> },
                    { title: 'Hoạt chất', dataIndex: 'activeIngredient' },
                    { title: 'Đơn vị', dataIndex: 'unit' },
                    { title: 'Quy cách liều', render: (_, m) => (m.doseUnit && m.dosesPerUnit && !(m.dosesPerUnit === 1 && m.doseUnit === m.unit) ? `${m.dosesPerUnit} ${m.doseUnit}/${m.unit}` : `1 liều = 1 ${m.unit}`) },
                    { title: 'Giá bán', dataIndex: 'price', align: 'right', render: money },
                    { title: 'Tồn tối thiểu', dataIndex: 'minStock', align: 'right' },
                    activeCol('medicine'),
                    editCol('medicine'),
                  ]}
                />
              </>
            ),
          },
          {
            key: 'room',
            label: 'Phòng',
            children: (
              <>
                <Button type="primary" icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => open('room', { type: 'EXAM' })}>Thêm phòng</Button>
                <Table
                  rowKey="id"
                  size="small"
                  dataSource={rooms}
                  pagination={false}
                  columns={[
                    { title: 'Phòng', dataIndex: 'code' },
                    { title: 'Loại', dataIndex: 'type', render: (t) => (t === 'LAB' ? <Tag color="purple">Cận lâm sàng</Tag> : <Tag color="cyan">Khám</Tag>) },
                    { title: 'Chuyên khoa', render: (_, r) => r.specialty.name },
                    activeCol('room'),
                    editCol('room'),
                  ]}
                />
              </>
            ),
          },
          {
            key: 'specialty',
            label: 'Chuyên khoa',
            children: (
              <>
                <Button type="primary" icon={<PlusOutlined />} style={{ marginBottom: 12 }} onClick={() => open('specialty', { isClinical: true })}>Thêm chuyên khoa</Button>
                <Table
                  rowKey="id"
                  size="small"
                  dataSource={specialties}
                  pagination={false}
                  columns={[
                    { title: 'Chuyên khoa', dataIndex: 'name' },
                    { title: 'Mô tả', dataIndex: 'description' },
                    { title: 'Loại', dataIndex: 'isClinical', render: (c) => (c ? 'Khám bệnh' : 'Cận lâm sàng') },
                    editCol('specialty'),
                  ]}
                />
              </>
            ),
          },
        ]}
      />
      <Modal open={!!editing} title={editing?.row.id ? 'Sửa' : 'Thêm mới'} onOk={save} confirmLoading={saving} onCancel={() => setEditing(null)} okText="Lưu" destroyOnHidden>
        <Form form={form} layout="vertical">
          {k === 'service' && (
            <>
              <Form.Item name="name" label="Tên dịch vụ" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="type" label="Loại" rules={[{ required: true }]}><Select options={Object.entries(SERVICE_TYPE).map(([value, label]) => ({ value, label }))} /></Form.Item>
              <Form.Item name="price" label="Giá (đ)" rules={[{ required: true }]} extra={editing?.row.id ? 'Đổi giá không ảnh hưởng hóa đơn đã lập; giá cũ được lưu vào lịch sử.' : undefined}>
                <MoneyInput step={10000} placeholder="Ví dụ 150.000" />
              </Form.Item>
              <Form.Item name="specialtyId" label="Chuyên khoa"><Select allowClear options={specialties.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.type !== b.type}>
                {({ getFieldValue }) => {
                  const isLab = getFieldValue('type') === 'LAB' || getFieldValue('type') === 'IMAGING';
                  const roomOpts = rooms
                    .filter((r) => !isLab || (r.type === 'LAB' && r.status === 'ACTIVE'))
                    .map((r) => ({ value: r.id, label: `${r.code} · ${r.specialty.name}` }));
                  return (
                    <Form.Item
                      name="roomId"
                      label="Phòng thực hiện (bắt buộc cho cận lâm sàng)"
                      rules={isLab ? [{ required: true, message: 'Chọn phòng cận lâm sàng đang hoạt động' }] : undefined}
                    >
                      <Select allowClear={!isLab} options={roomOpts} />
                    </Form.Item>
                  );
                }}
              </Form.Item>
            </>
          )}
          {k === 'medicine' && (
            <>
              <Form.Item name="name" label="Tên thuốc" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="activeIngredient" label="Hoạt chất" rules={[{ required: true }]} extra="Dùng để cảnh báo trùng hoạt chất và dị ứng"><Input /></Form.Item>
              <Form.Item name="strength" label="Hàm lượng"><Input placeholder="500mg" /></Form.Item>
              <Form.Item name="unit" label="Đơn vị" rules={[{ required: true }]}><Select options={['viên', 'gói', 'chai', 'tuýp', 'ống', 'lọ', 'hộp'].map((u) => ({ value: u, label: u }))} /></Form.Item>
              <Form.Item
                name="doseUnit"
                label="Đơn vị liều (thuốc đa liều)"
                extra="Bỏ trống với viên, gói, ống. Lọ xịt, chai siro, lọ nhỏ: chọn đơn vị bác sĩ kê mỗi lần dùng."
              >
                <Select allowClear placeholder="Mỗi liều là 1 đơn vị bán" options={['nhát xịt', 'ml', 'giọt'].map((u) => ({ value: u, label: u }))} />
              </Form.Item>
              <Form.Item noStyle shouldUpdate={(a, b) => a.doseUnit !== b.doseUnit || a.unit !== b.unit}>
                {({ getFieldValue }) =>
                  getFieldValue('doseUnit') && (
                    <Form.Item name="dosesPerUnit" label={`Số ${getFieldValue('doseUnit')} trong 1 ${getFieldValue('unit') ?? 'đơn vị'}`} rules={[{ required: true, message: 'Nhập số liều trong một đơn vị bán' }]}>
                      <InputNumber min={1} decimalSeparator="," style={{ width: '100%' }} placeholder="Ví dụ lọ xịt 120 nhát, chai 100 ml" />
                    </Form.Item>
                  )
                }
              </Form.Item>
              <Form.Item name="price" label="Giá bán (đ)" rules={[{ required: true }]}><MoneyInput step={500} placeholder="Ví dụ 25.000" /></Form.Item>
              <Form.Item name="minStock" label="Mức tồn tối thiểu"><CountInput /></Form.Item>
            </>
          )}
          {k === 'room' && (
            <>
              <Form.Item name="code" label="Số phòng" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="type" label="Loại"><Select options={[{ value: 'EXAM', label: 'Phòng khám' }, { value: 'LAB', label: 'Phòng cận lâm sàng' }]} /></Form.Item>
              <Form.Item name="specialtyId" label="Chuyên khoa" rules={[{ required: true }]}><Select options={specialties.map((s) => ({ value: s.id, label: s.name }))} /></Form.Item>
            </>
          )}
          {k === 'specialty' && (
            <>
              <Form.Item name="name" label="Tên chuyên khoa" rules={[{ required: true }]}><Input /></Form.Item>
              <Form.Item name="description" label="Mô tả"><Input /></Form.Item>
              <Form.Item name="isClinical" label="Chuyên khoa khám bệnh (bệnh nhân đặt lịch được)" valuePropName="checked"><Switch /></Form.Item>
            </>
          )}
        </Form>
      </Modal>
    </>
  );
}
