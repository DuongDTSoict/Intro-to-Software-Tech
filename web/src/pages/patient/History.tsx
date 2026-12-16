import { useEffect, useState } from 'react';
import { Segmented, Spin } from 'antd';
import { get } from '../../api';
import VisitHistory from '../../components/VisitHistory';
import { PageHeader } from '../../components/AppLayout';

/** BN6 Xem lịch sử khám: chẩn đoán, đơn thuốc, kết quả cận lâm sàng, hóa đơn; tải đơn thuốc PDF. */
export default function MyHistory() {
  const [profiles, setProfiles] = useState<any[]>([]);
  const [pid, setPid] = useState<number>();
  const [visits, setVisits] = useState<any[] | null>(null);

  useEffect(() => {
    get('/me/profiles').then((p) => {
      setProfiles(p);
      setPid(p[0]?.id);
    });
  }, []);
  useEffect(() => {
    if (!pid) return;
    setVisits(null);
    get(`/me/profiles/${pid}/history`).then(setVisits);
  }, [pid]);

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
