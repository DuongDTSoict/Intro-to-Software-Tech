import { useCallback, useEffect, useState } from 'react';
import { App, Button, Form, Input, Modal, Popconfirm, Select, Table, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { errorMessage, get, post, put } from '../../api';
import { ROLE } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import { useAuth } from '../../auth';

/** QT1 Quản lý nhân sự: thêm, sửa, khóa tài khoản; gán vai trò, chuyên khoa. */
export default function Staff() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const [rows, setRows] = useState<any[]>();
  const [specialties, setSpecialties] = useState<any[]>([]);
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [lockingId, setLockingId] = useState<number | null>(null);
  const [form] = Form.useForm();
  const role = Form.useWatch('role', form);

  const load = useCallback(() => {
    get('/admin/staff')
      .then(setRows)
      .catch((e) => { message.error(errorMessage(e)); setRows([]); });
  }, [message]);
  useEffect(() => {
    load();
    get('/catalog/specialties').then(setSpecialties).catch(() => setSpecialties([]));
  }, [load]);

  const open = (s: any) => {
    setEditing(s);
    form.resetFields();
    form.setFieldsValue(s.id ? { ...s, role: s.account.role, email: s.account.email, phone: s.account.phone } : { role: 'DOCTOR', doctorType: 'EXAM' });
  };
  const save = async () => {
    let v: any;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    if (v.role !== 'DOCTOR') {
      Object.assign(v, { specialtyId: null, doctorType: null, licenseNo: null });
    }
    setSaving(true);
    try {
      if (editing.id) await put(`/admin/staff/${editing.id}`, v);
      else await post('/admin/staff', v);
      message.success('Đã lưu');
      setEditing(null);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const lock = async (s: any, locked: boolean) => {
    if (lockingId !== null) return;
    setLockingId(s.id);
    try {
      await post(`/admin/staff/${s.id}/lock`, { locked });
      message.success(locked ? 'Đã khóa tài khoản' : 'Đã mở khóa');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setLockingId(null);
    }
  };

  return (
    <>
      <PageHeader title="Nhân sự" extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => open({})}>Thêm nhân viên</Button>} />
      <Table
        rowKey="id"
        size="small"
        loading={!rows}
        dataSource={rows}
        scroll={{ x: 900 }}
        columns={[
          { title: 'Họ tên', render: (_, s) => <><b>{s.fullName}</b><div className="muted">{s.title}</div></> },
          { title: 'Email', render: (_, s) => s.account.email },
          { title: 'Vai trò', render: (_, s) => <>{ROLE[s.account.role]}{s.doctorType && <Tag style={{ marginLeft: 6 }}>{s.doctorType === 'LAB' ? 'Cận lâm sàng' : 'Khám'}</Tag>}</> },
          { title: 'Chuyên khoa', render: (_, s) => s.specialty?.name ?? '—' },
          { title: 'Chứng chỉ hành nghề', dataIndex: 'licenseNo' },
          { title: 'Trạng thái', render: (_, s) => (s.account.status === 'LOCKED' ? <Tag color="red">Đã khóa</Tag> : <Tag color="green">Hoạt động</Tag>) },
          {
            title: '',
            render: (_, s) => (
              <>
                <Button size="small" type="link" onClick={() => open(s)}>Sửa</Button>
                {s.accountId !== user?.accountId &&
                  (s.account.status === 'LOCKED' ? (
                    <Button size="small" type="link" loading={lockingId === s.id} disabled={lockingId !== null} onClick={() => lock(s, false)}>Mở khóa</Button>
                  ) : (
                    <Popconfirm title="Khóa tài khoản? Nhân viên đã phát sinh giao dịch chỉ được khóa, không xóa." onConfirm={() => lock(s, true)} disabled={lockingId !== null}>
                      <Button size="small" type="link" danger loading={lockingId === s.id} disabled={lockingId !== null}>Khóa</Button>
                    </Popconfirm>
                  ))}
              </>
            ),
          },
        ]}
      />
      <Modal open={!!editing} title={editing?.id ? `Sửa · ${editing.fullName}` : 'Thêm nhân viên'} onOk={save} confirmLoading={saving} onCancel={() => setEditing(null)} okText="Lưu" destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item name="fullName" label="Họ tên" rules={[{ required: true }]}><Input /></Form.Item>
          <Form.Item name="email" label="Email đăng nhập" rules={[{ required: true, type: 'email' }]}><Input disabled={!!editing?.id} /></Form.Item>
          <Form.Item name="phone" label="Số điện thoại" rules={[{ pattern: /^0\d{9,10}$/, message: 'Số điện thoại không hợp lệ' }]}><Input /></Form.Item>
          <Form.Item name="role" label="Vai trò" rules={[{ required: true }]}>
            <Select options={['RECEPTIONIST', 'DOCTOR', 'PHARMACIST', 'ADMIN'].map((r) => ({ value: r, label: ROLE[r] }))} />
          </Form.Item>
          {role === 'DOCTOR' && (
            <Form.Item name="doctorType" label="Loại bác sĩ">
              <Select options={[{ value: 'EXAM', label: 'Bác sĩ khám' }, { value: 'LAB', label: 'Bác sĩ cận lâm sàng' }]} />
            </Form.Item>
          )}
          {role === 'DOCTOR' && (
            <Form.Item name="specialtyId" label="Chuyên khoa" rules={[{ required: true }]}>
              <Select options={specialties.map((s) => ({ value: s.id, label: s.name }))} />
            </Form.Item>
          )}
          <Form.Item name="title" label="Chức danh"><Input placeholder="BSCKI, ThS.BS, Dược sĩ..." /></Form.Item>
          {role === 'DOCTOR' && <Form.Item name="licenseNo" label="Số chứng chỉ hành nghề"><Input /></Form.Item>}
          <Form.Item name="password" label={editing?.id ? 'Đặt lại mật khẩu (bỏ trống nếu giữ nguyên)' : 'Mật khẩu'} rules={editing?.id ? [{ min: 6 }] : [{ required: true, min: 6 }]}>
            <Input.Password />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
