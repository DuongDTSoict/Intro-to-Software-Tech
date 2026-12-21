import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Form, Input, InputNumber, Modal, Segmented, Select, Space, Table, Tag, Typography, Upload } from 'antd';
import { CheckOutlined, ReloadOutlined, UploadOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { ageText, fmtDateTime, genderText, useInterval } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import { useLive } from '../../live';
import { FLAG_TEXT, type LabTemplate, findTemplate, flagOf, normalOf, refOf, refText, suggestConclusion, toText } from './labTemplates';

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
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [autoConclusion, setAutoConclusion] = useState(true);
  const tpl: LabTemplate | null = current ? findTemplate(current.service.name) : null;
  const gender = current?.visit.patient.gender;
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    get('/doctor/lab-orders', { status: tab })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
  }, [tab, message]);
  useEffect(() => {
    setRows(undefined);
    load();
  }, [load]);
  useLive(['lab'], load);
  useInterval(load, 60000);

  const open = (o: any) => {
    setCurrent(o);
    setFile(null);
    setValues({});
    setAutoConclusion(true);
    form.resetFields();
  };
  const setValue = (key: string, v: unknown) => {
    const next = { ...values, [key]: v };
    setValues(next);
    if (autoConclusion && tpl) form.setFieldValue('conclusion', suggestConclusion(tpl, next, gender));
  };
  const fillNormal = () => {
    if (!tpl) return;
    const next = Object.fromEntries(tpl.fields.map((f) => [f.key, normalOf(f, gender)]));
    setValues(next);
    if (autoConclusion) form.setFieldValue('conclusion', suggestConclusion(tpl, next, gender));
  };
  const save = async () => {
    let v: any;
    try {
      v = await form.validateFields();
    } catch {
      return;
    }
    if (tpl) {
      const missing = tpl.fields.filter((f) => values[f.key] === undefined || values[f.key] === null || values[f.key] === '');
      if (missing.length === tpl.fields.length) return message.error('Nhập ít nhất một chỉ số');
      const extra = (v.note ?? '').trim();
      v.resultValues = toText(tpl, values, gender) + (extra ? `\nGhi chú: ${extra}` : '');
      delete v.note;
    }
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
      <Modal open={!!current} title={`${current?.service.name} · ${current?.visit.patient.fullName}`} okText="Trả kết quả" onOk={save} confirmLoading={saving} onCancel={() => setCurrent(null)} width={tpl ? 820 : 640} destroyOnHidden>
        <Form form={form} layout="vertical">
          {tpl ? (
            <>
              <Space style={{ width: '100%', justifyContent: 'space-between', marginBottom: 8 }}>
                <Typography.Text strong>{tpl.imaging ? 'Mô tả hình ảnh' : 'Chỉ số'}</Typography.Text>
                <Button size="small" icon={<CheckOutlined />} onClick={fillNormal}>
                  Điền giá trị bình thường
                </Button>
              </Space>
              <Table
                size="small"
                rowKey="key"
                pagination={false}
                dataSource={tpl.fields}
                style={{ marginBottom: 16 }}
                columns={[
                  { title: tpl.imaging ? 'Bộ phận' : 'Chỉ số', dataIndex: 'label' },
                  {
                    title: 'Kết quả',
                    width: tpl.imaging ? 300 : 150,
                    render: (_, f) =>
                      f.kind === 'num' ? (
                        <InputNumber
                          style={{ width: '100%' }}
                          step={f.step ?? 1}
                          min={0}
                          decimalSeparator=","
                          value={values[f.key] as number | undefined}
                          onChange={(v) => setValue(f.key, v)}
                          suffix={f.unit || undefined}
                        />
                      ) : (
                        <Select
                          style={{ width: '100%' }}
                          placeholder="Chọn"
                          value={values[f.key] as string | undefined}
                          onChange={(v) => setValue(f.key, v)}
                          options={f.options.map((o) => ({ value: o, label: o }))}
                        />
                      ),
                  },
                  ...(tpl.imaging ? [] : [{ title: 'Tham chiếu', width: 110, render: (_: unknown, f: any) => (f.kind === 'num' ? <span className="muted">{refText(refOf(f, gender))}</span> : <span className="muted">{f.normal}</span>) }]),
                  {
                    title: '',
                    width: 90,
                    render: (_, f) => {
                      const flag = flagOf(f, values[f.key], gender);
                      return flag ? <Tag color={flag === 'L' ? 'blue' : 'red'}>{FLAG_TEXT[flag]}</Tag> : values[f.key] !== undefined && values[f.key] !== null && values[f.key] !== '' ? <Tag color="green">Bình thường</Tag> : null;
                    },
                  },
                ]}
              />
              <Form.Item name="note" label="Ghi chú thêm (không bắt buộc)">
                <Input placeholder={tpl.imaging ? 'Mô tả thêm nếu có' : 'Nhận xét thêm về mẫu bệnh phẩm nếu có'} />
              </Form.Item>
            </>
          ) : (
            <Form.Item name="resultValues" label="Chỉ số">
              <Input.TextArea rows={5} placeholder={'Mỗi chỉ số một dòng, ví dụ:\nWBC: 7.2 G/L (4-10)\nHGB: 135 g/L (120-160)'} />
            </Form.Item>
          )}
          <Form.Item
            name="conclusion"
            label={tpl ? 'Kết luận (tự gợi ý theo chỉ số, có thể sửa)' : 'Kết luận'}
            rules={[{ required: true, message: 'Nhập kết luận' }]}
            style={{ marginBottom: tpl ? 8 : undefined }}
          >
            <Input.TextArea rows={2} onChange={() => setAutoConclusion(false)} />
          </Form.Item>
          {tpl && (
            <Space wrap size={[6, 6]} style={{ marginBottom: 16 }}>
              {tpl.conclusions.map((c) => (
                <Tag
                  key={c}
                  style={{ cursor: 'pointer' }}
                  onClick={() => {
                    form.setFieldValue('conclusion', c);
                    setAutoConclusion(false);
                  }}
                >
                  {c}
                </Tag>
              ))}
            </Space>
          )}
          <Upload
            accept=".png,.jpg,.jpeg,.pdf"
            maxCount={1}
            beforeUpload={(f) => {
              if (!/\.(png|jpe?g|pdf)$/i.test(f.name)) {
                message.error('Chỉ chấp nhận tệp ảnh (.png, .jpg, .jpeg) hoặc PDF');
                return Upload.LIST_IGNORE;
              }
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
