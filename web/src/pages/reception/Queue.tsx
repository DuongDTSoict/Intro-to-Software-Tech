import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Badge, Button, Card, Checkbox, Col, Empty, Form, List, Modal, Popconfirm, Radio, Row, Select, Space, Statistic, Table, Tag, Typography } from 'antd';
import { PlusOutlined, ReloadOutlined, UserAddOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { fmtTime, today, useInterval } from '../../format';
import { PRIORITY, StatusTag, VISIT_STATUS } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import PatientSelect from '../../components/PatientSelect';
import PatientForm, { fromFormValues } from '../../components/PatientForm';
import { useLive } from '../../live';

/** LT3 Tiếp nhận bệnh nhân, LT4 Phân phòng khám, cùng hàng đợi của cả phòng khám hôm nay. */
export default function ReceptionQueue() {
  const { message, modal } = App.useApp();
  const [appts, setAppts] = useState<any[]>();
  const [visits, setVisits] = useState<any[]>();
  const [rooms, setRooms] = useState<any[]>([]);
  const [walkIn, setWalkIn] = useState(false);
  const [moving, setMoving] = useState<any>(null);
  const [busyAppt, setBusyAppt] = useState<number | null>(null);
  const [cancellingId, setCancellingId] = useState<number | null>(null);

  const load = useCallback(() => {
    get('/reception/appointments', { date: today() })
      .then(setAppts)
      .catch((e) => { message.error(errorMessage(e)); setAppts([]); });
    get('/reception/visits', { date: today() })
      .then(setVisits)
      .catch((e) => { message.error(errorMessage(e)); setVisits([]); });
  }, [message]);
  useEffect(() => {
    load();
    get('/catalog/rooms').then(setRooms).catch(() => setRooms([]));
  }, [load]);
  useLive(['queue', 'appointments'], load);
  useInterval(load, 60000);

  const checkIn = async (a: any, emergency = false) => {
    if (busyAppt !== null) return;
    setBusyAppt(a.id);
    try {
      const v = await post(`/reception/appointments/${a.id}/check-in`, { emergency });
      modal.success({
        title: 'Đã tiếp nhận',
        content: (
          <>
            <p>
              {v.patient.fullName} · Phòng <b>{v.room.code}</b> · Số thứ tự <b style={{ fontSize: 20 }}>{v.queueNo}</b>
            </p>
            {v.late && <Typography.Text type="warning">Đến muộn quá 15 phút: xếp chung với khách đến trực tiếp.</Typography.Text>}
          </>
        ),
      });
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setBusyAppt(null);
    }
  };

  const cancelVisit = async (id: number) => {
    if (cancellingId !== null) return;
    setCancellingId(id);
    try {
      await post(`/reception/visits/${id}/cancel`);
      message.success('Đã hủy lượt khám');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setCancellingId(null);
    }
  };

  const pending = appts?.filter((a) => a.status === 'BOOKED') ?? [];
  const count = (s: string[]) => visits?.filter((v) => s.includes(v.status)).length ?? 0;

  return (
    <>
      <PageHeader
        title="Tiếp nhận & hàng đợi"
        extra={
          <>
            <Button icon={<ReloadOutlined />} onClick={load} />
            <Button type="primary" icon={<UserAddOutlined />} onClick={() => setWalkIn(true)}>
              Khách đến trực tiếp
            </Button>
          </>
        }
      />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Lịch hẹn chờ tiếp nhận" value={pending.length} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Đang chờ / đang khám" value={count(['WAITING', 'IN_EXAM'])} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Chờ thu tiền" value={count(['AWAITING_LAB_PAYMENT', 'AWAITING_PAYMENT'])} styles={{ content: { color: '#d48806' } }} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Hoàn tất" value={count(['COMPLETED'])} styles={{ content: { color: '#389e0d' } }} /></Card></Col>
      </Row>
      <Row gutter={[16, 16]}>
        <Col xs={24} xl={9}>
          <Card title={<>Lịch hẹn hôm nay <Badge count={pending.length} style={{ background: '#0f766e' }} /></>} size="small">
            {pending.length === 0 ? (
              <Empty description="Không còn lịch hẹn chờ tiếp nhận" />
            ) : (
              <List
                dataSource={pending}
                renderItem={(a: any) => (
                  <List.Item
                    actions={[
                      <Button key="in" type="primary" size="small" loading={busyAppt === a.id} disabled={busyAppt !== null} onClick={() => checkIn(a)}>
                        Tiếp nhận
                      </Button>,
                      <Popconfirm key="em" title="Tiếp nhận ca ưu tiên/cấp cứu?" onConfirm={() => checkIn(a, true)} disabled={busyAppt !== null}>
                        <Button size="small" danger disabled={busyAppt !== null}>
                          Ưu tiên
                        </Button>
                      </Popconfirm>,
                    ]}
                  >
                    <List.Item.Meta
                      title={<><b>{a.slot}</b> · {a.patient.fullName}</>}
                      description={`${a.patient.code} · BS ${a.doctor.fullName} (${a.doctor.specialty?.name})`}
                    />
                  </List.Item>
                )}
              />
            )}
          </Card>
        </Col>
        <Col xs={24} xl={15}>
          <Card title="Lượt khám hôm nay" size="small">
            <Table
              rowKey="id"
              size="small"
              loading={!visits}
              dataSource={visits}
              pagination={{ pageSize: 15 }}
              scroll={{ x: 600 }}
              columns={[
                { title: 'Số', dataIndex: 'queueNo', width: 44, render: (n) => <b>{n}</b> },
                { title: 'Bệnh nhân', render: (_, v) => <>{v.patient.fullName}<div className="muted">{v.patient.code}</div></> },
                { title: 'Phòng · bác sĩ', render: (_, v) => <><b>{v.room.code}</b> · đến {fmtTime(v.arrivedAt)}<div className="muted">{v.doctor.fullName}</div></> },
                { title: 'Trạng thái', width: 132, render: (_, v) => <Space orientation="vertical" size={2}><StatusTag map={VISIT_STATUS} value={v.status} /><StatusTag map={PRIORITY} value={v.priority} /></Space> },
                {
                  title: '',
                  width: 96,
                  fixed: 'right',
                  render: (_, v) =>
                    v.status === 'WAITING' && (
                      <Space size={2} orientation="vertical">
                        <Button size="small" onClick={() => setMoving(v)}>Đổi phòng</Button>
                        {/* Đã vào khám (quay lại sau CLS, tạm hoãn) thì máy chủ không cho hủy: không hiện nút. */}
                        {!v.startedAt && (
                          <Popconfirm title="Bệnh nhân bỏ về? Hủy lượt khám này." onConfirm={() => cancelVisit(v.id)} disabled={cancellingId !== null}>
                            <Button size="small" danger type="text" loading={cancellingId === v.id} disabled={cancellingId !== null}>Hủy</Button>
                          </Popconfirm>
                        )}
                      </Space>
                    ),
                },
              ]}
            />
          </Card>
        </Col>
      </Row>
      <WalkInModal open={walkIn} onClose={() => setWalkIn(false)} onDone={load} />
      <MoveModal visit={moving} rooms={rooms} onClose={() => setMoving(null)} onDone={load} />
    </>
  );
}

function WalkInModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp();
  const [patientId, setPatientId] = useState<number>();
  const [createdPatient, setCreatedPatient] = useState<any>(null);
  const [specialties, setSpecialties] = useState<any[]>([]);
  const [specialtyId, setSpecialtyId] = useState<number>();
  const [suggest, setSuggest] = useState<any[]>([]);
  const [pick, setPick] = useState<string>();
  const [emergency, setEmergency] = useState(false);
  const [saving, setSaving] = useState(false);
  const [creating, setCreating] = useState(false);
  const [creatingSaving, setCreatingSaving] = useState(false);
  const [form] = Form.useForm();
  const suggestReqRef = useRef(0);

  useEffect(() => {
    if (open) {
      get('/catalog/specialties', { clinical: true }).then(setSpecialties).catch(() => setSpecialties([]));
      setPatientId(undefined);
      setCreatedPatient(null);
      setSpecialtyId(undefined);
      setSuggest([]);
      setPick(undefined);
      setEmergency(false);
    }
  }, [open]);
  useEffect(() => {
    setSuggest([]);
    setPick(undefined);
    if (!specialtyId) return;
    const reqId = ++suggestReqRef.current;
    get('/reception/suggest', { specialtyId })
      .then((s) => {
        if (reqId !== suggestReqRef.current) return;
        setSuggest(s);
        setPick(s[0] ? `${s[0].doctorId}-${s[0].roomId}` : undefined);
      })
      .catch((e) => {
        if (reqId === suggestReqRef.current) message.error(errorMessage(e));
      });
  }, [specialtyId, message]);

  const createPatient = async () => {
    let v: any;
    try {
      v = fromFormValues(await form.validateFields());
    } catch {
      return;
    }
    setCreatingSaving(true);
    try {
      const p = await post('/reception/patients', v);
      message.success(`Đã lập hồ sơ ${p.code}`);
      setCreatedPatient(p);
      setPatientId(p.id);
      setCreating(false);
      form.resetFields();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setCreatingSaving(false);
    }
  };

  const submit = async () => {
    const [doctorId, roomId] = (pick ?? '').split('-').map(Number);
    setSaving(true);
    try {
      const v = await post('/reception/walk-in', { patientId, doctorId, roomId, emergency });
      message.success(`${v.patient.fullName}: phòng ${v.room.code}, số ${v.queueNo}`);
      onDone();
      onClose();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onCancel={onClose} title="Tiếp nhận khách đến trực tiếp" okText="Tiếp nhận" onOk={submit} confirmLoading={saving} okButtonProps={{ disabled: !patientId || !pick }} width={680} destroyOnHidden>
      <Typography.Text strong>1. Hồ sơ bệnh nhân</Typography.Text>
      <Space.Compact style={{ width: '100%', margin: '8px 0 16px' }}>
        <PatientSelect value={patientId} selectedPatient={createdPatient} onChange={(id) => setPatientId(id)} />
        <Button icon={<PlusOutlined />} onClick={() => setCreating(true)}>
          Lập hồ sơ mới
        </Button>
      </Space.Compact>
      <Typography.Text strong>2. Chuyên khoa</Typography.Text>
      <Select style={{ width: '100%', margin: '8px 0 16px' }} placeholder="Chọn chuyên khoa" value={specialtyId} onChange={setSpecialtyId} options={specialties.map((s) => ({ value: s.id, label: s.name }))} />
      {specialtyId && (
        <>
          <Typography.Text strong>3. Phòng khám</Typography.Text>{' '}
          <Typography.Text type="secondary">— hệ thống gợi ý phòng ít người chờ nhất, lễ tân quyết định</Typography.Text>
          {suggest.length === 0 ? (
            <Empty description="Không có bác sĩ chuyên khoa này làm việc hôm nay" />
          ) : (
            <Radio.Group style={{ width: '100%', marginTop: 8 }} value={pick} onChange={(e) => setPick(e.target.value)}>
              <Space orientation="vertical" style={{ width: '100%' }}>
                {suggest.map((s, i) => (
                  <Radio key={`${s.doctorId}-${s.roomId}`} value={`${s.doctorId}-${s.roomId}`}>
                    Phòng <b>{s.roomCode}</b> · BS {s.doctorName} · ca {s.shift} · <Tag color={s.waiting ? 'gold' : 'green'}>{s.waiting} người chờ</Tag>
                    {s.ended ? <Tag>đã hết ca</Tag> : i === 0 && <Tag color="cyan">Gợi ý</Tag>}
                  </Radio>
                ))}
              </Space>
            </Radio.Group>
          )}
        </>
      )}
      <div style={{ marginTop: 16 }}>
        <Checkbox checked={emergency} onChange={(e) => setEmergency(e.target.checked)}>
          Ca cấp cứu / nhóm ưu tiên (người cao tuổi, trẻ nhỏ, phụ nữ có thai...)
        </Checkbox>
      </div>
      <Modal open={creating} title="Lập hồ sơ cho khách chưa có tài khoản" onOk={createPatient} confirmLoading={creatingSaving} onCancel={() => { setCreating(false); form.resetFields(); }} okText="Lập hồ sơ" width={720} destroyOnHidden>
        <PatientForm form={form} />
      </Modal>
    </Modal>
  );
}

function MoveModal({ visit, rooms, onClose, onDone }: { visit: any; rooms: any[]; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp();
  const [roomId, setRoomId] = useState<number>();
  const [doctors, setDoctors] = useState<any[]>([]);
  const [doctorId, setDoctorId] = useState<number>();
  const [saving, setSaving] = useState(false);
  const room = rooms.find((r) => r.id === roomId);
  useEffect(() => {
    setRoomId(undefined);
    setDoctorId(undefined);
  }, [visit]);
  useEffect(() => {
    if (room) get('/catalog/doctors', { specialtyId: room.specialtyId }).then(setDoctors).catch(() => setDoctors([]));
    else setDoctors([]);
  }, [room]);
  const save = async () => {
    setSaving(true);
    try {
      await post(`/reception/visits/${visit.id}/room`, { roomId, doctorId });
      message.success('Đã đổi phòng');
      onDone();
      onClose();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open={!!visit} title={`Đổi phòng · ${visit?.patient.fullName}`} onOk={save} confirmLoading={saving} onCancel={onClose} okText="Đổi" okButtonProps={{ disabled: !roomId }}>
      <Space orientation="vertical" style={{ width: '100%' }}>
        <Select placeholder="Phòng mới" style={{ width: '100%' }} value={roomId} onChange={(v) => { setRoomId(v); setDoctorId(undefined); }} options={rooms.filter((r) => r.type === 'EXAM' && r.status === 'ACTIVE').map((r) => ({ value: r.id, label: `${r.code} · ${r.specialty.name}` }))} />
        <Select placeholder="Bác sĩ (giữ nguyên nếu bỏ trống)" allowClear style={{ width: '100%' }} value={doctorId} onChange={setDoctorId} options={doctors.map((d) => ({ value: d.id, label: d.fullName }))} />
        <Typography.Text type="secondary">Đổi sang phòng khác thì bệnh nhân nhận số thứ tự mới; chỉ đổi bác sĩ trong cùng phòng thì giữ số cũ.</Typography.Text>
      </Space>
    </Modal>
  );
}
