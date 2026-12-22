import { useEffect, useState } from 'react';
import { App, Segmented, Spin } from 'antd';
import { errorMessage, get } from '../../api';
import VisitHistory from '../../components/VisitHistory';
import { PageHeader } from '../../components/AppLayout';

/** BN6 Xem lịch sử khám: chẩn đoán, đơn thuốc, kết quả cận lâm sàng, hóa đơn; tải đơn thuốc PDF. */
export default function MyHistory() {
  const { message } = App.useApp();
  const [profiles, setProfiles] = useState<any[]>([]);
  const [pid, setPid] = useState<number>();
  const [visits, setVisits] = useState<any[] | null>(null);

  useEffect(() => {
    let alive = true;
    get('/me/profiles')
      .then((p) => {
        if (!alive) return;
        setProfiles(p);
        if (p.length === 0) {
          setVisits([]);
        } else {
          setPid(p[0].id);
        }
      })
      .catch((e) => {
        if (!alive) return;
        message.error(errorMessage(e));
        setVisits([]);
      });
    return () => { alive = false; };
  }, [message]);
  useEffect(() => {
    if (!pid) return;
    let alive = true;
    setVisits(null);
    get(`/me/profiles/${pid}/history`)
      .then((data) => { if (alive) setVisits(data); })
      .catch((e) => {
        if (!alive) return;
        message.error(errorMessage(e));
        setVisits([]);
      });
    return () => { alive = false; };
  }, [pid, message]);

  return (
    <>
      <PageHeader
        title="Lịch sử khám"
        extra={profiles.length > 1 && <Segmented value={pid} onChange={(v) => setPid(v as number)} options={profiles.map((p) => ({ value: p.id, label: `${p.fullName} (${p.relation ?? 'tôi'})` }))} />}
      />
      {visits === null ? <Spin /> : <VisitHistory visits={visits} patient={profiles.find((p) => p.id === pid)} showInvoices />}
    </>
  );
}
