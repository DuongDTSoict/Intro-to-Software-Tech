import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { App, Button, Input, Modal, Table } from 'antd';
import dayjs from 'dayjs';
import { errorMessage, get, post } from '../../api';
import { APPT_STATUS, StatusTag } from '../../labels';
import { fmtDate } from '../../format';
import { PageHeader } from '../../components/AppLayout';

/** BN4 Hủy lịch khám (trước giờ khám ít nhất 1 tiếng). */
export default function MyAppointments() {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>();
  const [cancelling, setCancelling] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const load = useCallback(() => {
    get('/me/appointments')
      .then(setRows)
      .catch((e) => { message.error(errorMessage(e)); setRows([]); });
  }, [message]);
  useEffect(() => {
    load();
  }, [load]);

  const cancel = async () => {
    setSaving(true);
    try {
      await post(`/me/appointments/${cancelling.id}/cancel`, { reason });
      message.success('Đã hủy lịch hẹn. Khung giờ đã được mở lại.');
      setCancelling(null);
      setReason('');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Lịch hẹn của tôi" extra={<Link to="/benh-nhan/dat-lich"><Button type="primary">Đặt lịch mới</Button></Link>} />
      <Table
        rowKey="id"
        loading={!rows}
        dataSource={rows}
        scroll={{ x: 720 }}
        columns={[
          { title: 'Mã', render: (_, a) => `LH${String(a.id).padStart(6, '0')}`, width: 100 },
          { title: 'Ngày giờ', render: (_, a) => <b>{a.slot} · {fmtDate(a.date)}</b> },
          { title: 'Người khám', render: (_, a) => <>{a.patient.fullName}{a.patient.relation && <span className="muted"> ({a.patient.relation})</span>}</> },
          { title: 'Bác sĩ', render: (_, a) => <>{a.doctor.fullName}<div className="muted">{a.doctor.specialty?.name}</div></> },
          { title: 'Lý do', dataIndex: 'reason', render: (v, a) => (a.status === 'CANCELLED' ? <span className="muted">Hủy: {a.cancelReason}</span> : v) },
          { title: 'Trạng thái', render: (_, a) => <StatusTag map={APPT_STATUS} value={a.status} /> },
          {
            title: '',
            render: (_, a) => {
              if (a.status !== 'BOOKED') return null;
              const hoursLeft = dayjs(`${a.date.slice(0, 10)} ${a.slot}`).diff(dayjs(), 'minute') / 60;
              return hoursLeft >= 1 ? (
                <Button danger size="small" onClick={() => { setReason(''); setCancelling(a); }}>
                  Hủy lịch
                </Button>
              ) : (
                <span className="muted" style={{ fontSize: 12 }}>Còn dưới 1 tiếng: liên hệ lễ tân để hủy</span>
              );
            },
          },
        ]}
      />
      <Modal open={!!cancelling} title="Hủy lịch hẹn" okText="Xác nhận hủy" okButtonProps={{ danger: true, disabled: !reason.trim() }} confirmLoading={saving} onOk={cancel} onCancel={() => { setCancelling(null); setReason(''); }}>
        <p>
          Hủy lịch {cancelling?.slot} ngày {fmtDate(cancelling?.date)} với BS {cancelling?.doctor.fullName}?
        </p>
        <Input.TextArea rows={3} placeholder="Lý do hủy (bắt buộc)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
    </>
  );
}
