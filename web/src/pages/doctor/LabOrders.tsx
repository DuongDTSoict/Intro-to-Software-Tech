import { useCallback, useEffect, useState } from 'react';
import { App, Button, Form, Input, Modal, Segmented, Table, Upload } from 'antd';
import { ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { ageText, fmtDateTime, genderText, useInterval } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import { useLive } from '../../live';

const toBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1]);
    r.onerror = reject;
    r.readAsDataURL(file);
  });

/** BS5 Nhập kết quả cận lâm sàng: chỉ thấy phiếu đã thu tiền gửi đến phòng mình. */
export default function LabOrders() {
  const { message } = App.useApp();
  const [tab, setTab] = useState<'PAID' | 'DONE'>('PAID');
  const [rows, setRows] = useState<any[]>();
  const [current, setCurrent] = useState<any>(null);
  const [file, setFile] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();

  const load = useCallback(() => get('/doctor/lab-orders', { status: tab }).then(setRows), [tab]);
  useEffect(() => {
    setRows(undefined);
    load();
  }, [load]);
  useLive(['lab'], load);
  useInterval(load, 60000);

  const open = (o: any) => {
    setCurrent(o);
    setFile(null);
    form.resetFields();
  };
  const save = async () => {
    const v = await form.validateFields();
    setSaving(true);
    try {
      await post(`/doctor/lab-orders/${current.id}/result`, {
        ...v,
        ...(file ? { fileName: file.name, fileBase64: await toBase64(file) } : {}),
      });
      message.success('Đã trả kết quả. Bệnh nhân quay lại phòng khám được ưu tiên gọi trước.');
      setCurrent(null);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Phiếu cận lâm sàng"
        extra={
          <>
            <Segmented value={tab} onChange={(v) => setTab(v as any)} options={[{ value: 'PAID', label: 'Chờ thực hiện' }, { value: 'DONE', label: 'Đã trả hôm nay' }]} />
            <Button icon={<ReloadOutlined />} onClick={load} />
          </>
        }
      />
      <Table
        rowKey="id"
        loading={!rows}
        dataSource={rows}
        scroll={{ x: 760 }}
        columns={[
          { title: 'Phiếu', render: (_, o) => `CĐ${String(o.id).padStart(6, '0')}`, width: 100 },
          { title: 'Dịch vụ', render: (_, o) => <b>{o.service.name}</b> },
          { title: 'Phòng', render: (_, o) => o.room?.code, width: 70 },
          { title: 'Bệnh nhân', render: (_, o) => <>{o.visit.patient.fullName}<div className="muted">{o.visit.patient.code} · {genderText(o.visit.patient.gender)} {ageText(o.visit.patient.dob)}</div></> },
          { title: 'BS chỉ định', render: (_, o) => o.visit.doctor.fullName },
          { title: tab === 'PAID' ? 'Chỉ định lúc' : 'Trả lúc', render: (_, o) => fmtDateTime(tab === 'PAID' ? o.createdAt : o.resultAt) },
          tab === 'PAID'
            ? { title: '', render: (_, o) => <Button type="primary" size="small" onClick={() => open(o)}>Nhập kết quả</Button> }
            : { title: 'Kết luận', dataIndex: 'conclusion' },
        ]}
      />
      <Modal open={!!current} title={`${current?.service.name} · ${current?.visit.patient.fullName}`} okText="Trả kết quả" onOk={save} confirmLoading={saving} onCancel={() => setCurrent(null)} width={640} destroyOnHidden>
        <Form form={form} layout="vertical">
          <Form.Item name="resultValues" label="Chỉ số">
            <Input.TextArea rows={5} placeholder={'Mỗi chỉ số một dòng, ví dụ:\nWBC: 7.2 G/L (4-10)\nHGB: 135 g/L (120-160)'} />
          </Form.Item>
          <Form.Item name="conclusion" label="Kết luận" rules={[{ required: true, message: 'Nhập kết luận' }]}>
            <Input.TextArea rows={2} />
          </Form.Item>
          <Upload
            accept=".png,.jpg,.jpeg,.pdf"
            maxCount={1}
            beforeUpload={(f) => {
              if (f.size > 10 * 1024 * 1024) {
                message.error('Tệp tối đa 10 MB');
                return Upload.LIST_IGNORE;
              }
              setFile(f);
              return false;
            }}
            onRemove={() => setFile(null)}
          >
            <Button icon={<UploadOutlined />}>Đính kèm ảnh hoặc PDF</Button>
          </Upload>
        </Form>
      </Modal>
    </>
  );
}
