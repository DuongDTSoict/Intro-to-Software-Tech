import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Card, Col, Descriptions, Input, Result, Row, Select, Typography } from 'antd';
import dayjs from 'dayjs';
import { errorMessage, get, post } from '../../api';
import SlotPicker, { Choice } from '../../components/SlotPicker';
import { PageHeader } from '../../components/AppLayout';

/** BN3 Đặt lịch khám. */
export default function Book() {
  const { message } = App.useApp();
  const nav = useNavigate();
  const [profiles, setProfiles] = useState<any[]>([]);
  const [patientId, setPatientId] = useState<number>();
  const [choice, setChoice] = useState<Choice>({});
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [done, setDone] = useState<any>(null);
  const [doctorName, setDoctorName] = useState('');

  useEffect(() => {
    get('/me/profiles')
      .then((p) => {
        setProfiles(p);
        setPatientId(p[0]?.id);
      })
      .catch((e) => message.error(errorMessage(e)));
  }, [message]);

  useEffect(() => {
    if (!choice.doctorId) {
      setDoctorName('');
      return;
    }
    let alive = true;
    get('/catalog/doctors')
      .then((ds) => { if (alive) setDoctorName(ds.find((d: any) => d.id === choice.doctorId)?.fullName ?? ''); })
      .catch(() => { if (alive) setDoctorName(''); });
    return () => { alive = false; };
  }, [choice.doctorId]);

  const submit = async () => {
    setSaving(true);
    try {
      const appt = await post('/me/appointments', { patientId, doctorId: choice.doctorId, date: choice.date, slot: choice.slot, reason });
      setDone(appt);
    } catch (e: any) {
      message.error(errorMessage(e));
      if (e.response?.status === 409) {
        setChoice({ ...choice, slot: undefined });
        setReloadKey((k) => k + 1);
      }
    } finally {
      setSaving(false);
    }
  };

  if (done) {
    return (
      <Result
        status="success"
        title="Đặt lịch thành công"
        subTitle={`Mã lịch hẹn LH${String(done.id).padStart(6, '0')} · ${done.slot} ngày ${dayjs(done.date.slice(0, 10)).format('DD/MM/YYYY')} · BS ${done.doctor.fullName} (${done.doctor.specialty?.name})`}
        extra={[
          <Button type="primary" key="list" onClick={() => nav('/benh-nhan/lich-hen')}>
            Xem lịch hẹn
          </Button>,
          <Button key="again" onClick={() => { setDone(null); setChoice({}); setReason(''); }}>
            Đặt lịch khác
          </Button>,
        ]}
      />
    );
  }

  const ready = patientId && choice.doctorId && choice.date && choice.slot;
  return (
    <>
      <PageHeader title="Đặt lịch khám" />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={16}>
          <Card title="1. Người khám" size="small" style={{ marginBottom: 16 }}>
            <Select
              style={{ width: '100%', maxWidth: 360 }}
              value={patientId}
              onChange={setPatientId}
              options={profiles.map((p) => ({ value: p.id, label: `${p.fullName}${p.relation ? ` (${p.relation})` : ' (tôi)'} · ${p.code}` }))}
            />
            <div style={{ marginTop: 8 }}>
              <Typography.Text type="secondary">Đặt cho người thân? Thêm hồ sơ ở mục Hồ sơ.</Typography.Text>
            </div>
          </Card>
          <Card title="2. Chuyên khoa, bác sĩ và giờ khám" size="small" style={{ marginBottom: 16 }}>
            <SlotPicker value={choice} onChange={setChoice} reloadKey={reloadKey} />
          </Card>
          <Card title="3. Lý do khám" size="small">
            <Input.TextArea rows={3} maxLength={500} showCount value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Ví dụ: ho, sốt 2 ngày" />
          </Card>
        </Col>
        <Col xs={24} lg={8}>
          <Card title="Xác nhận" size="small" style={{ position: 'sticky', top: 80 }}>
            <Descriptions column={1} size="small">
              <Descriptions.Item label="Người khám">{profiles.find((p) => p.id === patientId)?.fullName ?? '—'}</Descriptions.Item>
              <Descriptions.Item label="Bác sĩ">{doctorName || '—'}</Descriptions.Item>
              <Descriptions.Item label="Ngày">{choice.date ? dayjs(choice.date).format('dddd, DD/MM/YYYY') : '—'}</Descriptions.Item>
              <Descriptions.Item label="Giờ">{choice.slot ?? '—'}</Descriptions.Item>
            </Descriptions>
            <Typography.Paragraph type="secondary" style={{ fontSize: 12 }}>
              Vui lòng đến trước giờ hẹn 10 phút. Đến muộn quá 15 phút sẽ được xếp chung với khách đến trực tiếp. Có thể tự hủy trước giờ khám ít nhất 1 tiếng.
            </Typography.Paragraph>
            <Button type="primary" block size="large" disabled={!ready} loading={saving} onClick={submit}>
              Đặt lịch
            </Button>
          </Card>
        </Col>
      </Row>
    </>
  );
}
