import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Badge, Button, DatePicker, Input, Modal, Select, Space, Table, Tabs, Typography } from 'antd';
import { PlusOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { errorMessage, get, post } from '../../api';
import { APPT_STATUS, StatusTag } from '../../labels';
import { fmtDate } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import { DATE_FORMATS } from '../../components/DateInput';
import PatientSelect from '../../components/PatientSelect';
import SlotPicker, { Choice } from '../../components/SlotPicker';
import { useLive } from '../../live';

/** LT2 Quản lý lịch hẹn: xem theo ngày và bác sĩ; đặt hộ, đổi giờ, hủy. */
export default function ReceptionAppointments() {
  const { message } = App.useApp();
  const [date, setDate] = useState<Dayjs>(dayjs());
  const [doctorId, setDoctorId] = useState<number>();
  const [doctors, setDoctors] = useState<any[]>([]);
  const [rows, setRows] = useState<any[]>();
  const [affected, setAffected] = useState<any[]>([]);
  const [booking, setBooking] = useState(false);
  const [moving, setMoving] = useState<any>(null);
  const [cancelling, setCancelling] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    setRows(undefined);
    get('/reception/appointments', { date: date.format('YYYY-MM-DD'), doctorId })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
    get('/reception/appointments-affected')
      .then((data) => { if (req === reqRef.current) setAffected(data); })
      .catch(() => { if (req === reqRef.current) setAffected([]); });
  }, [date, doctorId, message]);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['appointments'], load);
  useEffect(() => {
    get('/catalog/doctors').then(setDoctors).catch(() => {});
  }, []);

  const cancel = async () => {
    setSaving(true);
    try {
      await post(`/reception/appointments/${cancelling.id}/cancel`, { reason });
      message.success('Đã hủy lịch hẹn');
      setCancelling(null);
      setReason('');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const columns = (withDate: boolean) => [
    ...(withDate ? [{ title: 'Ngày', render: (_: any, a: any) => fmtDate(a.date) }] : []),
    { title: 'Giờ', dataIndex: 'slot', render: (s: string) => <b>{s}</b>, width: 70 },
    { title: 'Bệnh nhân', render: (_: any, a: any) => <>{a.patient.fullName}<div className="muted">{a.patient.code} · {a.patient.phone}</div></> },
    { title: 'Bác sĩ', render: (_: any, a: any) => <>{a.doctor.fullName}<div className="muted">{a.doctor.specialty?.name}</div></> },
    { title: 'Lý do', dataIndex: 'reason', ellipsis: true },
    { title: 'Trạng thái', render: (_: any, a: any) => <StatusTag map={APPT_STATUS} value={a.status} /> },
    {
      title: '',
      render: (_: any, a: any) =>
        a.status === 'BOOKED' && (
          <Space size={4}>
            <Button size="small" onClick={() => setMoving(a)}>Đổi giờ</Button>
            <Button size="small" danger type="text" onClick={() => { setReason(''); setCancelling(a); }}>Hủy</Button>
          </Space>
        ),
    },
  ];

  return (
    <>
      <PageHeader title="Lịch hẹn" extra={<Button type="primary" icon={<PlusOutlined />} onClick={() => setBooking(true)}>Đặt lịch hộ</Button>} />
      <Tabs
        items={[
          {
            key: 'day',
            label: 'Theo ngày',
            children: (
              <>
                <Space wrap style={{ marginBottom: 12 }}>
                  <DatePicker value={date} onChange={(d) => d && setDate(d)} format={['dddd, DD/MM/YYYY', ...DATE_FORMATS]} allowClear={false} />
                  <Select allowClear placeholder="Tất cả bác sĩ" style={{ width: 240 }} value={doctorId} onChange={setDoctorId} options={doctors.map((d) => ({ value: d.id, label: `${d.fullName} · ${d.specialty?.name}` }))} />
                </Space>
                <Table rowKey="id" size="small" loading={!rows} dataSource={rows} columns={columns(false)} scroll={{ x: 800 }} pagination={{ pageSize: 20 }} />
              </>
            ),
          },
          {
            key: 'affected',
            label: <>Cần đổi lịch <Badge count={affected.length} /></>,
            children: (
              <>
                <Typography.Paragraph type="secondary">Lịch hẹn mà bác sĩ không còn lịch làm việc ở khung giờ đó (nghỉ đột xuất, đổi ca). Liên hệ bệnh nhân để đổi giờ hoặc hủy.</Typography.Paragraph>
                <Table rowKey="id" size="small" dataSource={affected} columns={columns(true)} scroll={{ x: 800 }} />
              </>
            ),
          },
        ]}
      />
      <BookModal open={booking} onClose={() => setBooking(false)} onDone={load} />
      <RescheduleModal appt={moving} onClose={() => setMoving(null)} onDone={load} />
      <Modal open={!!cancelling} title="Hủy lịch hẹn" okText="Xác nhận hủy" okButtonProps={{ danger: true, disabled: !reason.trim() }} confirmLoading={saving} onOk={cancel} onCancel={() => { setCancelling(null); setReason(''); }}>
        <p>
          {cancelling?.patient.fullName} · {cancelling?.slot} {fmtDate(cancelling?.date)}
        </p>
        <Input.TextArea rows={3} placeholder="Lý do hủy (bắt buộc)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </>
  );
}

function BookModal({ open, onClose, onDone }: { open: boolean; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp();
  const [patientId, setPatientId] = useState<number>();
  const [choice, setChoice] = useState<Choice>({});
  const [reason, setReason] = useState('');
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (open) {
      setPatientId(undefined);
      setChoice({});
      setReason('');
    }
  }, [open]);
  const submit = async () => {
    setSaving(true);
    try {
      const a = await post('/reception/appointments', { patientId, doctorId: choice.doctorId, date: choice.date, slot: choice.slot, reason });
      message.success(`Đã đặt lịch ${a.slot} ${fmtDate(a.date)} cho ${a.patient.fullName}`);
      onDone();
      onClose();
    } catch (e: any) {
      message.error(errorMessage(e));
      if (e.response?.status === 409) {
        setChoice((c) => ({ ...c, slot: undefined }));
        setReloadKey((k) => k + 1);
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open={open} title="Đặt lịch hộ" onCancel={onClose} onOk={submit} confirmLoading={saving} okText="Đặt lịch" width={760} okButtonProps={{ disabled: !patientId || !choice.slot }} destroyOnHidden>
      <Space orientation="vertical" style={{ width: '100%' }} size="middle">
        <PatientSelect value={patientId} onChange={(id) => setPatientId(id)} />
        <SlotPicker value={choice} onChange={setChoice} reloadKey={reloadKey} />
        <Input placeholder="Lý do khám" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Space>
    </Modal>
  );
}

function RescheduleModal({ appt, onClose, onDone }: { appt: any; onClose: () => void; onDone: () => void }) {
  const { message } = App.useApp();
  const [choice, setChoice] = useState<Choice>({});
  const [reloadKey, setReloadKey] = useState(0);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (appt) setChoice({ specialtyId: appt.doctor.specialtyId, doctorId: appt.doctorId });
  }, [appt]);
  const submit = async () => {
    setSaving(true);
    try {
      await post(`/reception/appointments/${appt.id}/reschedule`, { doctorId: choice.doctorId, date: choice.date, slot: choice.slot });
      message.success('Đã đổi giờ hẹn');
      onDone();
      onClose();
    } catch (e: any) {
      message.error(errorMessage(e));
      if (e.response?.status === 409) {
        setChoice((c) => ({ ...c, slot: undefined }));
        setReloadKey((k) => k + 1);
      }
    } finally {
      setSaving(false);
    }
  };
  return (
    <Modal open={!!appt} title={`Đổi giờ hẹn · ${appt?.patient.fullName}`} onCancel={onClose} onOk={submit} confirmLoading={saving} okText="Đổi giờ" width={760} okButtonProps={{ disabled: !choice.slot }} destroyOnHidden>
      <Typography.Paragraph type="secondary">
        Lịch hiện tại: {appt?.slot} {fmtDate(appt?.date)} · BS {appt?.doctor.fullName}
      </Typography.Paragraph>
      {appt && <SlotPicker value={choice} onChange={setChoice} reloadKey={reloadKey} />}
    </Modal>
  );
}
