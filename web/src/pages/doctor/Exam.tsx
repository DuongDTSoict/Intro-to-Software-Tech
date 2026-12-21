import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  Alert,
  App,
  AutoComplete,
  Button,
  Card,
  Col,
  Descriptions,
  Divider,
  Form,
  Input,
  InputNumber,
  List,
  Modal,
  Popconfirm,
  Row,
  Select,
  Space,
  Spin,
  Switch,
  Table,
  Tag,
  Typography,
} from 'antd';
import { ArrowLeftOutlined, DeleteOutlined, ExperimentOutlined, PlusOutlined, SaveOutlined } from '@ant-design/icons';
import { errorMessage, get, post, put } from '../../api';
import { ageText, fmtDate, genderText, money, rxQuantity } from '../../format';
import { LAB_STATUS, StatusTag, VISIT_STATUS, SERVICE_TYPE } from '../../labels';
import VisitHistory, { LabResults, RecordView, RxTable } from '../../components/VisitHistory';
import SlotPicker, { Choice } from '../../components/SlotPicker';
import { useLive } from '../../live';

const ICD10 = [
  ['J00', 'Viêm mũi họng cấp (cảm lạnh)'],
  ['J01.9', 'Viêm xoang cấp'],
  ['J02.9', 'Viêm họng cấp'],
  ['J03.9', 'Viêm amidan cấp'],
  ['J04.0', 'Viêm thanh quản cấp'],
  ['J30.3', 'Viêm mũi dị ứng quanh năm'],
  ['J30.4', 'Viêm mũi dị ứng'],
  ['J31.2', 'Viêm họng mạn tính'],
  ['J32.9', 'Viêm mũi xoang mạn tính'],
  ['J33.9', 'Polyp mũi'],
  ['J34.2', 'Vẹo vách ngăn mũi'],
  ['J35.0', 'Viêm amidan mạn tính'],
  ['J35.2', 'Quá phát VA'],
  ['J37.0', 'Viêm thanh quản mạn tính'],
  ['J38.2', 'Hạt xơ dây thanh'],
  ['K21.9', 'Trào ngược họng thanh quản'],
  ['H60.9', 'Viêm tai ngoài'],
  ['H61.2', 'Nút ráy tai'],
  ['H65.2', 'Viêm tai giữa ứ dịch mạn tính'],
  ['H66.0', 'Viêm tai giữa cấp mủ'],
  ['H66.9', 'Viêm tai giữa cấp'],
  ['H81.1', 'Chóng mặt tư thế kịch phát lành tính'],
  ['H90.3', 'Nghe kém tiếp nhận hai tai'],
  ['H91.2', 'Điếc đột ngột'],
  ['H93.1', 'Ù tai'],
  ['R04.0', 'Chảy máu mũi'],
  ['T16', 'Dị vật trong tai'],
  ['T17.1', 'Dị vật trong mũi'],
];

interface RxRow {
  key: number;
  medicineId?: number;
  dosePerTime: number;
  timesPerDay: number;
  days: number;
  usage?: string;
  overrideReason?: string;
}

/** Màn hình khám: BS2 bệnh sử, BS3 bệnh án, BS4 chỉ định, BS6 kê đơn, BS7 hẹn tái khám — trên một màn hình. */
export default function Exam() {
  const { id } = useParams();
  const nav = useNavigate();
  const { message, modal } = App.useApp();
  const [data, setData] = useState<{ visit: any; history: any[]; currentMeds: any[] }>();
  const [services, setServices] = useState<any[]>([]);
  const [medicines, setMedicines] = useState<any[]>([]);
  const [recordForm] = Form.useForm();
  const [addendumForm] = Form.useForm();
  const [labPick, setLabPick] = useState<number[]>([]);
  const [rows, setRows] = useState<RxRow[]>([]);
  const [rxNote, setRxNote] = useState('');
  const [warnings, setWarnings] = useState<{ index: number; message: string }[]>([]);
  const [finishOpen, setFinishOpen] = useState(false);
  const [addendumOpen, setAddendumOpen] = useState(false);
  const [followUp, setFollowUp] = useState(false);
  const [fuChoice, setFuChoice] = useState<Choice>({});
  const [fuReloadKey, setFuReloadKey] = useState(0);
  const [saving, setSaving] = useState('');
  const [finishing, setFinishing] = useState(false);

  const load = useCallback(async () => {
    const d = await get(`/doctor/visits/${id}`);
    setData(d);
    recordForm.resetFields();
    recordForm.setFieldsValue(d.visit.record ?? {});
    const rx = d.visit.prescription;
    setRows(rx ? rx.items.map((it: any, i: number) => ({ key: i, medicineId: it.medicineId, dosePerTime: it.dosePerTime, timesPerDay: it.timesPerDay, days: it.days, usage: it.usage, overrideReason: it.overrideReason ?? undefined })) : []);
    setRxNote(rx?.note ?? '');
    setWarnings([]);
  }, [id, recordForm]);

  useEffect(() => {
    load().catch((e) => message.error(errorMessage(e)));
    get('/catalog/services').then((s) => setServices(s.filter((x: any) => x.type !== 'EXAM'))).catch((e) => message.error(errorMessage(e)));
    get('/catalog/medicines').then(setMedicines).catch((e) => message.error(errorMessage(e)));
  }, [load, message]);

  const v = data?.visit;
  const editable = v?.status === 'IN_EXAM';
  useLive(['queue', 'lab'], () => {
    if (!editable) load().catch(() => {});
  });
  const p = v?.patient;
  const medById = useMemo(() => new Map(medicines.map((m) => [m.id, m])), [medicines]);

  if (!data) return <Spin />;

  const run = async (key: string, fn: () => Promise<any>, ok?: string) => {
    setSaving(key);
    try {
      const r = await fn();
      if (ok) message.success(ok);
      return r;
    } catch (e: any) {
      message.error(errorMessage(e));
      throw e;
    } finally {
      setSaving('');
    }
  };

  const saveRecord = async () => {
    try {
      const rec = await run('record', () => put(`/doctor/visits/${id}/record`, recordForm.getFieldsValue()), 'Đã lưu bệnh án');
      setData((prev) => (prev ? { ...prev, visit: { ...prev.visit, record: rec } } : prev));
    } catch {
      /* toast đã hiển thị trong run() */
    }
  };
  const call = () => run('call', () => post(`/doctor/visits/${id}/call`)).then(load).catch(() => {});
  const saveAddendum = async () => {
    let values: any;
    try {
      values = await addendumForm.validateFields();
    } catch {
      return;
    }
    try {
      const rec = await run('addendum', () => post(`/doctor/visits/${id}/addendum`, values), 'Đã thêm bản bổ sung bệnh án');
      setData((prev) => (prev ? { ...prev, visit: { ...prev.visit, record: rec } } : prev));
      addendumForm.resetFields();
      setAddendumOpen(false);
    } catch {
      /* giữ nguyên modal và nội dung để bác sĩ sửa lại */
    }
  };
  /** Ghi bệnh án đang nhập, không hiện thông báo; ném lỗi để nơi gọi xử lý. */
  const putRecord = async () => {
    const rec = await put(`/doctor/visits/${id}/record`, recordForm.getFieldsValue());
    setData((prev) => (prev ? { ...prev, visit: { ...prev.visit, record: rec } } : prev));
  };
  /** Lưu cả bệnh án và đơn thuốc nháp trước khi rời màn hình (gửi CLS, tạm hoãn, kết thúc). */
  const saveDraft = async (): Promise<boolean> => {
    if (rows.some((r) => r.medicineId) || v.prescription) return saveRx(true);
    try {
      await run('record', putRecord);
      return true;
    } catch {
      return false;
    }
  };
  const requeue = async () => {
    if (!(await saveDraft())) return;
    try {
      await run('requeue', () => post(`/doctor/visits/${id}/requeue`));
      nav('/bac-si/hang-doi');
    } catch {
      /* toast đã hiển thị trong run() */
    }
  };
  const sendLabs = async () => {
    if (!(await saveDraft())) return;
    try {
      await run('lab', () => post(`/doctor/visits/${id}/lab-orders`, { serviceIds: labPick }), 'Đã gửi chỉ định. Bệnh nhân ra quầy lễ tân đóng phí.');
      setLabPick([]);
      nav('/bac-si/hang-doi');
    } catch {
      /* toast đã hiển thị trong run() */
    }
  };
  const saveRx = async (quiet = false) => {
    const validItems = rows.filter((r) => r.medicineId);
    if (validItems.length === 0 && !v.prescription) {
      message.warning('Vui lòng chọn ít nhất một thuốc trước khi lưu đơn');
      return false;
    }
    setSaving('rx');
    try {
      // Đơn có dòng > 30 ngày: lưu bệnh án trước để mã ICD-10 mạn tính có hiệu lực.
      // Đơn đều <= 30 ngày: lưu đơn trước, vì máy chủ không cho đổi khỏi mã mạn tính khi đơn nháp cũ còn dòng > 30 ngày.
      const recordFirst = validItems.some((r) => r.days > 30);
      if (recordFirst) await putRecord();
      const r = await put(`/doctor/visits/${id}/prescription`, {
        note: rxNote,
        items: validItems.map(({ key, ...r }) => r),
      });
      setWarnings(r.warnings);
      setData((prev) => (prev ? { ...prev, visit: { ...prev.visit, prescription: r.prescription } } : prev));
      if (r.prescription) {
        setRows(
          r.prescription.items.map((it: any, i: number) => ({
            key: i,
            medicineId: it.medicineId,
            dosePerTime: it.dosePerTime,
            timesPerDay: it.timesPerDay,
            days: it.days,
            usage: it.usage,
            overrideReason: it.overrideReason ?? undefined,
          })),
        );
      } else {
        setRows([]);
      }
      if (!recordFirst) await putRecord();
      if (!quiet) message.success(validItems.length > 0 ? 'Đã lưu đơn thuốc và bệnh án' : 'Đã xóa đơn thuốc');
      return true;
    } catch (e: any) {
      const w = e.response?.data?.warnings;
      if (w) setWarnings(w);
      message.error(errorMessage(e));
      return false;
    } finally {
      setSaving('');
    }
  };
  const finish = async () => {
    if (!recordForm.getFieldValue('diagnosis')?.trim()) {
      message.error('Vui lòng ghi chẩn đoán trước khi kết thúc khám');
      return;
    }
    if (followUp && !fuChoice.slot) {
      message.error('Vui lòng chọn khung giờ tái khám hoặc tắt Hẹn tái khám');
      return;
    }
    setFinishing(true);
    try {
      if (!(await saveDraft())) {
        setFinishOpen(false);
        return;
      }
      const r = await run('finish', () => post(`/doctor/visits/${id}/finish`, followUp && fuChoice.slot ? { followUp: { date: fuChoice.date, slot: fuChoice.slot } } : {}));
      setFinishOpen(false);
      modal.success({
        title: 'Đã kết thúc khám',
        content: (
          <>
            Hóa đơn cuối lượt: <b>{money(r.invoice.total)}</b>. Bệnh nhân ra quầy lễ tân thanh toán.
            {r.followUp && <div>Đã hẹn tái khám {r.followUp.slot} ngày {fmtDate(r.followUp.date)}.</div>}
          </>
        ),
      });
      nav('/bac-si/hang-doi');
    } catch (e: any) {
      if (e?.response?.status === 409) {
        setFuChoice((c) => ({ ...c, slot: undefined }));
        setFuReloadKey((k) => k + 1);
      }
    } finally {
      setFinishing(false);
    }
  };

  const updateRow = (key: number, patch: Partial<RxRow>) => setRows((rs) => rs.map((r) => (r.key === key ? { ...r, ...patch } : r)));
  // Chỉ số cảnh báo từ máy chủ tính trên các dòng đã chọn thuốc.
  const warningFor = (r: RxRow) => warnings.find((w) => w.index === rows.filter((x) => x.medicineId).indexOf(r));
  const labsPending = v.labOrders.some((o: any) => ['PENDING_PAYMENT', 'PAID'].includes(o.status));

  return (
    <>
      <div className="page-header">
        <Space wrap>
          <Button icon={<ArrowLeftOutlined />} onClick={() => nav('/bac-si/hang-doi')} />
          <h2 style={{ margin: 0 }}>
            {p.fullName} <span className="muted" style={{ fontSize: 14, fontWeight: 400 }}>{p.code} · {genderText(p.gender)} · {ageText(p.dob)} · Số {v.queueNo}, phòng {v.room.code}</span>
          </h2>
          <StatusTag map={VISIT_STATUS} value={v.status} />
        </Space>
        <Space>
          {v.status === 'WAITING' && <Button type="primary" loading={saving === 'call'} onClick={call}>Gọi vào khám</Button>}
          {editable && (
            <Popconfirm title="Đưa bệnh nhân về hàng chờ (giữ ưu tiên)?" onConfirm={requeue}>
              <Button loading={saving === 'requeue'}>Tạm hoãn</Button>
            </Popconfirm>
          )}
          {editable && (
            <Button type="primary" disabled={labsPending} onClick={() => setFinishOpen(true)}>
              Kết thúc khám
            </Button>
          )}
        </Space>
      </div>

      <Row gutter={[16, 16]}>
        <Col xs={24} xl={8}>
          <Card size="small" title="Thông tin bệnh nhân" style={{ marginBottom: 16 }}>
            {p.allergies && <Alert type="error" showIcon title={<>Dị ứng: <b>{p.allergies}</b></>} style={{ marginBottom: 12 }} />}
            <Descriptions size="small" column={1}>
              <Descriptions.Item label="Ngày sinh">{fmtDate(p.dob)}</Descriptions.Item>
              <Descriptions.Item label="Tiền sử">{p.medicalHistory || '—'}</Descriptions.Item>
              <Descriptions.Item label="Lý do khám">{v.appointment?.reason || '—'}</Descriptions.Item>
            </Descriptions>
            {data.currentMeds.length > 0 && (
              <>
                <Divider style={{ margin: '8px 0' }} />
                <Typography.Text strong>Thuốc đang dùng</Typography.Text>
                {data.currentMeds.map((m, i) => (
                  <div key={i}>
                    • {m.name} <span className="muted">({m.activeIngredient}) đến {fmtDate(m.until)}</span>
                  </div>
                ))}
              </>
            )}
          </Card>
          <Card size="small" title={`Bệnh sử (${data.history.length} lần khám)`} styles={{ body: { padding: 8 } }}>
            <VisitHistory visits={data.history} patient={p} compact />
          </Card>
        </Col>

        <Col xs={24} xl={16}>
          <Card
            size="small"
            title="Sinh hiệu & bệnh án"
            style={{ marginBottom: 16 }}
            extra={
              editable ? (
                <Button icon={<SaveOutlined />} loading={saving === 'record'} onClick={saveRecord}>Lưu</Button>
              ) : v.record?.locked ? (
                <Button size="small" icon={<PlusOutlined />} onClick={() => setAddendumOpen(true)}>Thêm bản bổ sung</Button>
              ) : null
            }
          >
            {editable ? (
              <Form form={recordForm} layout="vertical">
                <Row gutter={12}>
                  <Col xs={12} md={6}><Form.Item name="pulse" label="Mạch (lần/phút)"><InputNumber min={20} max={250} precision={0} style={{ width: '100%' }} /></Form.Item></Col>
                  <Col xs={12} md={6}><Form.Item name="temperature" label="Nhiệt độ (°C)"><InputNumber min={34} max={43} step={0.1} style={{ width: '100%' }} /></Form.Item></Col>
                  <Col xs={12} md={6}><Form.Item name="bloodPressure" label="Huyết áp (mmHg)"><Input placeholder="120/80" /></Form.Item></Col>
                  <Col xs={12} md={6}><Form.Item name="weight" label="Cân nặng (kg)"><InputNumber min={1} max={300} step={0.1} style={{ width: '100%' }} /></Form.Item></Col>
                  <Col span={24}><Form.Item name="symptoms" label="Triệu chứng"><Input.TextArea rows={2} /></Form.Item></Col>
                  <Col xs={24} md={8}>
                    <Form.Item name="icd10" label="Mã ICD-10">
                      <AutoComplete
                        options={ICD10.map(([c, n]) => ({ value: c, label: `${c} · ${n}` }))}
                        filterOption={(input, o) => (o?.label as string).toLowerCase().includes(input.toLowerCase())}
                        onSelect={(c) => !recordForm.getFieldValue('diagnosis') && recordForm.setFieldValue('diagnosis', ICD10.find((x) => x[0] === c)?.[1])}
                      />
                    </Form.Item>
                  </Col>
                  <Col xs={24} md={16}><Form.Item name="diagnosis" label="Chẩn đoán"><Input /></Form.Item></Col>
                  <Col span={24}><Form.Item name="advice" label="Lời dặn" style={{ marginBottom: 0 }}><Input.TextArea rows={2} /></Form.Item></Col>
                </Row>
              </Form>
            ) : (
              <RecordView record={v.record} />
            )}
          </Card>

          <Card size="small" title={<><ExperimentOutlined /> Cận lâm sàng</>} style={{ marginBottom: 16 }}>
            {v.labOrders.length > 0 && (
              <>
                <Space wrap style={{ marginBottom: 8 }}>
                  {v.labOrders.map((o: any) => (
                    <Tag key={o.id}>{o.service.name} · <StatusTag map={LAB_STATUS} value={o.status} /></Tag>
                  ))}
                </Space>
                <LabResults orders={v.labOrders.filter((o: any) => o.status === 'DONE')} />
              </>
            )}
            {editable && (
              <Space.Compact style={{ width: '100%', marginTop: 8 }}>
                <Select
                  mode="multiple"
                  placeholder="Chọn xét nghiệm, chẩn đoán hình ảnh"
                  style={{ width: '100%' }}
                  value={labPick}
                  onChange={setLabPick}
                  optionFilterProp="label"
                  options={['LAB', 'IMAGING'].map((t) => ({
                    label: SERVICE_TYPE[t],
                    options: services.filter((s) => s.type === t).map((s) => ({ value: s.id, label: `${s.name} · ${money(s.price)} · ${s.room?.code ?? ''}` })),
                  }))}
                />
                <Popconfirm title="Gửi chỉ định? Bệnh nhân cần đóng phí trước khi làm." onConfirm={sendLabs} disabled={!labPick.length}>
                  <Button type="primary" disabled={!labPick.length} loading={saving === 'lab'}>Gửi chỉ định</Button>
                </Popconfirm>
              </Space.Compact>
            )}
            {!editable && v.labOrders.length === 0 && <Typography.Text type="secondary">Không có chỉ định</Typography.Text>}
          </Card>

          <Card
            size="small"
            title="Đơn thuốc"
            extra={editable && <Button icon={<SaveOutlined />} loading={saving === 'rx'} onClick={() => saveRx()}>Lưu đơn</Button>}
          >
            {editable ? (
              <>
                {warnings.length > 0 && (
                  <Alert type="warning" showIcon style={{ marginBottom: 12 }} title="Cảnh báo kê đơn" description={warnings.map((w) => <div key={w.index}>{w.message}. Ghi lý do ở dòng tương ứng để kê tiếp.</div>)} />
                )}
                <Table
                  size="small"
                  rowKey="key"
                  pagination={false}
                  dataSource={rows}
                  scroll={{ x: 820 }}
                  columns={[
                    {
                      title: 'Thuốc',
                      width: 280,
                      render: (_, r) => {
                        const m = r.medicineId ? medById.get(r.medicineId) : null;
                        const qty = m ? rxQuantity(r.dosePerTime, r.timesPerDay, r.days, m.dosesPerUnit) : 0;
                        const totalDoses = r.dosePerTime * r.timesPerDay * r.days;
                        return (
                          <>
                            <Select
                              showSearch
                              style={{ width: '100%' }}
                              placeholder="Chọn thuốc"
                              value={r.medicineId}
                              optionFilterProp="label"
                              onChange={(medicineId) => {
                                const nextMed = medById.get(medicineId);
                                const isWhole = nextMed?.doseUnit && nextMed.doseUnit !== 'ml';
                                const dosePerTime = isWhole ? Math.max(1, Math.round(r.dosePerTime || 1)) : r.dosePerTime;
                                updateRow(r.key, { medicineId, dosePerTime });
                                setWarnings([]);
                              }}
                              options={medicines.map((x) => ({ value: x.id, label: `${x.name} ${x.strength ?? ''} (${x.activeIngredient})` }))}
                            />
                            {m && (
                              <div style={{ fontSize: 12, marginTop: 2 }}>
                                Tồn {m.available} {m.unit} · cần {qty} {m.unit}
                                {m.dosesPerUnit && (
                                  <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                                    {' '}(tổng {+totalDoses.toFixed(2)} {m.doseUnit}, {m.dosesPerUnit} {m.doseUnit}/{m.unit})
                                  </Typography.Text>
                                )}
                                {qty > m.available && <Tag color="orange" style={{ marginLeft: 4 }}>thiếu {qty - Math.max(0, m.available)} → mua ngoài</Tag>}
                              </div>
                            )}
                            {warningFor(r) && (
                              <Input size="small" status="warning" style={{ marginTop: 4 }} placeholder="Lý do kê tiếp (bắt buộc)" value={r.overrideReason} onChange={(e) => updateRow(r.key, { overrideReason: e.target.value })} />
                            )}
                          </>
                        );
                      },
                    },
                    {
                      title: 'Liều/lần',
                      width: 100,
                      render: (_, r) => {
                        const m = r.medicineId ? medById.get(r.medicineId) : null;
                        const doseUnit = m?.doseUnit || m?.unit;
                        const whole = m?.doseUnit && m.doseUnit !== 'ml'; // nhát xịt, giọt: số nguyên
                        return (
                          <>
                            <InputNumber min={whole ? 1 : 0.25} step={whole ? 1 : 0.5} precision={whole ? 0 : undefined} value={r.dosePerTime} onChange={(x) => { if (x != null) updateRow(r.key, { dosePerTime: Number(x) }); }} style={{ width: '100%' }} />
                            {doseUnit && <div style={{ fontSize: 12, marginTop: 2, color: '#888' }}>{doseUnit}/lần</div>}
                          </>
                        );
                      },
                    },
                    { title: 'Lần/ngày', width: 90, render: (_, r) => <InputNumber min={1} max={6} precision={0} value={r.timesPerDay} onChange={(x) => { if (x != null) updateRow(r.key, { timesPerDay: Number(x) }); }} style={{ width: '100%' }} /> },
                    { title: 'Số ngày', width: 90, render: (_, r) => <InputNumber min={1} max={90} precision={0} value={r.days} onChange={(x) => { if (x != null) updateRow(r.key, { days: Number(x) }); }} style={{ width: '100%' }} /> },
                    { title: 'Cách dùng', render: (_, r) => <Input placeholder="Uống sau ăn" value={r.usage} onChange={(e) => updateRow(r.key, { usage: e.target.value })} /> },
                    { title: '', width: 40, render: (_, r) => <Button type="text" danger icon={<DeleteOutlined />} onClick={() => { setRows((rs) => rs.filter((x) => x.key !== r.key)); setWarnings([]); }} /> },
                  ]}
                />
                <Button type="dashed" icon={<PlusOutlined />} block style={{ margin: '8px 0' }} onClick={() => setRows((rs) => [...rs, { key: Date.now(), dosePerTime: 1, timesPerDay: 2, days: 5 }])}>
                  Thêm thuốc
                </Button>
                <Input placeholder="Ghi chú đơn thuốc" value={rxNote} onChange={(e) => setRxNote(e.target.value)} />
                <Typography.Paragraph type="secondary" style={{ fontSize: 12, marginTop: 8, marginBottom: 0 }}>
                  Tối đa 30 ngày mỗi thuốc; bệnh mạn tính theo mã ICD-10 trong danh mục được kê đến 90 ngày (Thông tư 26/2025/TT-BYT).
                </Typography.Paragraph>
              </>
            ) : v.prescription ? (
              <RxTable rx={v.prescription} />
            ) : (
              <Typography.Text type="secondary">Không kê đơn</Typography.Text>
            )}
          </Card>
        </Col>
      </Row>

      <Modal open={finishOpen} title="Kết thúc khám" okText="Kết thúc khám" onOk={finish} confirmLoading={finishing} onCancel={() => setFinishOpen(false)} width={720} destroyOnHidden>
        <List size="small" bordered style={{ marginBottom: 16 }}>
          <List.Item>Chẩn đoán: <b>{recordForm.getFieldValue('diagnosis') || <Typography.Text type="danger">chưa có — bắt buộc</Typography.Text>}</b></List.Item>
          <List.Item>Đơn thuốc: {rows.filter((r) => r.medicineId).length} thuốc</List.Item>
        </List>
        <Space style={{ marginBottom: 12 }}>
          <Switch checked={followUp} onChange={setFollowUp} /> Hẹn tái khám
        </Space>
        {followUp && <SlotPicker fixedDoctorId={v.doctorId} value={fuChoice} onChange={setFuChoice} reloadKey={fuReloadKey} />}
      </Modal>
      <Modal
        open={addendumOpen}
        title="Bổ sung bệnh án sau khi khóa"
        okText="Lưu bổ sung"
        onOk={saveAddendum}
        confirmLoading={saving === 'addendum'}
        onCancel={() => { setAddendumOpen(false); addendumForm.resetFields(); }}
        destroyOnHidden
      >
        <Form form={addendumForm} layout="vertical">
          <Form.Item name="reason" label="Lý do bổ sung" rules={[{ required: true, message: 'Nhập lý do bổ sung' }]}>
            <Input placeholder="Ví dụ: Cập nhật ghi chú theo kết quả xét nghiệm gửi muộn" />
          </Form.Item>
          <Form.Item name="text" label="Nội dung bổ sung" rules={[{ required: true, message: 'Nhập nội dung bổ sung' }]}>
            <Input.TextArea rows={4} />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
