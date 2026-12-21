import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Form, Input, Modal, Table, Tag } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import { errorMessage, get, post, put } from '../../api';
import { ageText, fmtDate, genderText } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import PatientForm, { fromFormValues, toFormValues } from '../../components/PatientForm';

/** LT1 Tra cứu và lập hồ sơ. */
export default function ReceptionPatients() {
  const { message } = App.useApp();
  const [q, setQ] = useState('');
  const [rows, setRows] = useState<any[]>();
  const [editing, setEditing] = useState<any>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const reqRef = useRef(0);
  const load = useCallback((query = q) => {
    const req = ++reqRef.current;
    get('/reception/patients', { q: query })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
  }, [q, message]);
  useEffect(() => {
    load('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const open = (p: any) => {
    setEditing(p);
    form.resetFields();
    form.setFieldsValue(toFormValues(p));
  };
  const save = async () => {
    let v: any;
    try {
      v = fromFormValues(await form.validateFields());
    } catch {
      return;
    }
    setSaving(true);
    try {
      const p = editing.id ? await put(`/reception/patients/${editing.id}`, v) : await post('/reception/patients', v);
      message.success(editing.id ? 'Đã cập nhật hồ sơ' : `Đã lập hồ sơ ${p.code}`);
      setEditing(null);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Hồ sơ bệnh nhân" extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => open({})}>Lập hồ sơ</Button>} />
      <Input.Search placeholder="Tìm theo mã hồ sơ, họ tên hoặc số điện thoại" allowClear enterButton="Tìm" value={q} onChange={(e) => setQ(e.target.value)} onSearch={(v) => load(v)} style={{ maxWidth: 520, marginBottom: 16 }} />
      <Table
        rowKey="id"
        size="small"
        loading={!rows}
        dataSource={rows}
        scroll={{ x: 900 }}
        onRow={(p) => ({ onDoubleClick: () => open(p) })}
        columns={[
          { title: 'Mã hồ sơ', dataIndex: 'code', width: 110 },
          { title: 'Họ tên', dataIndex: 'fullName', render: (v, p) => <b onClick={() => open(p)} style={{ cursor: 'pointer' }}>{v}</b> },
          { title: 'Ngày sinh', render: (_, p) => `${fmtDate(p.dob)}${p.dob ? ` (${ageText(p.dob)})` : ''}` },
          { title: 'Giới', render: (_, p) => genderText(p.gender) },
          { title: 'Điện thoại', dataIndex: 'phone' },
          { title: 'Nơi cư trú', dataIndex: 'address', ellipsis: true },
          { title: 'Dị ứng', dataIndex: 'allergies', render: (v) => v && <Tag color="red">{v}</Tag> },
          { title: 'Tài khoản', render: (_, p) => (p.accountId ? <Tag color="cyan">Có</Tag> : <Tag>Chưa</Tag>) },
          { title: '', render: (_, p) => <Button size="small" onClick={() => open(p)}>Sửa</Button> },
        ]}
      />
      <Modal open={!!editing} title={editing?.id ? `Hồ sơ ${editing.code}` : 'Lập hồ sơ mới'} onOk={save} confirmLoading={saving} onCancel={() => setEditing(null)} okText="Lưu" width={760} destroyOnHidden>
        <PatientForm form={form} initial={editing} />
      </Modal>
    </>
  );
}
