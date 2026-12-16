import { useEffect, useState } from 'react';
import { Button, Empty, Segmented, Select, Space, Spin, Typography } from 'antd';
import dayjs from 'dayjs';
import { get } from '../api';

export interface Choice {
  specialtyId?: number;
  doctorId?: number;
  date?: string;
  slot?: string;
}

/** Chọn chuyên khoa → bác sĩ → ngày → khung giờ 15 phút còn trống. */
export default function SlotPicker({ value, onChange, fixedDoctorId, reloadKey }: { value: Choice; onChange: (v: Choice) => void; fixedDoctorId?: number; reloadKey?: number }) {
  const [specialties, setSpecialties] = useState<any[]>([]);
  const [doctors, setDoctors] = useState<any[]>([]);
  const [days, setDays] = useState<string[]>([]);
  const [slots, setSlots] = useState<{ slot: string; available: boolean }[] | null>(null);
  const doctorId = fixedDoctorId ?? value.doctorId;

  useEffect(() => {
    if (fixedDoctorId) return;
    get('/catalog/specialties', { clinical: true }).then(setSpecialties);
  }, [fixedDoctorId]);

  useEffect(() => {
    if (fixedDoctorId || !value.specialtyId) return setDoctors([]);
    get('/catalog/doctors', { specialtyId: value.specialtyId }).then(setDoctors);
  }, [value.specialtyId, fixedDoctorId]);

  useEffect(() => {
    if (!doctorId) return setDays([]);
    get<string[]>(`/catalog/doctors/${doctorId}/days`).then((d) => {
      setDays(d);
      if (!value.date || !d.includes(value.date)) onChange({ ...value, doctorId, date: d[0], slot: undefined });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [doctorId]);

  useEffect(() => {
    if (!doctorId || !value.date) return setSlots(null);
    setSlots(null);
    get(`/catalog/doctors/${doctorId}/slots`, { date: value.date }).then(setSlots);
  }, [doctorId, value.date, reloadKey]);

  const morning = slots?.filter((s) => s.slot < '12:00') ?? [];
  const afternoon = slots?.filter((s) => s.slot >= '12:00') ?? [];
  const renderSlots = (list: typeof morning) => (
    <div className="slot-grid">
      {list.map((s) => (
        <Button key={s.slot} disabled={!s.available} type={value.slot === s.slot ? 'primary' : 'default'} onClick={() => onChange({ ...value, doctorId, slot: s.slot })}>
          {s.slot}
        </Button>
      ))}
    </div>
  );

  return (
    <Space direction="vertical" style={{ width: '100%' }} size="middle">
      {!fixedDoctorId && (
        <Space wrap style={{ width: '100%' }}>
          <Select
            style={{ minWidth: 220 }}
            placeholder="Chọn chuyên khoa"
            value={value.specialtyId}
            onChange={(specialtyId) => onChange({ specialtyId })}
            options={specialties.map((s) => ({ value: s.id, label: s.name }))}
          />
          <Select
            style={{ minWidth: 240 }}
            placeholder="Chọn bác sĩ"
            value={value.doctorId}
            disabled={!value.specialtyId}
            onChange={(id) => onChange({ specialtyId: value.specialtyId, doctorId: id })}
            options={doctors.map((d) => ({ value: d.id, label: `${d.title ?? 'BS'} ${d.fullName}` }))}
          />
        </Space>
      )}
      {doctorId &&
        (days.length ? (
          <Segmented
            value={value.date}
            onChange={(date) => onChange({ ...value, doctorId, date: date as string, slot: undefined })}
            options={days.slice(0, 14).map((d) => ({
              value: d,
              label: (
                <div style={{ padding: '4px 2px', lineHeight: 1.3 }}>
                  <div style={{ fontSize: 12, textTransform: 'capitalize' }}>{dayjs(d).format('dd')}</div>
                  <b>{dayjs(d).format('DD/MM')}</b>
                </div>
              ),
            }))}
            style={{ maxWidth: '100%', overflowX: 'auto' }}
          />
        ) : (
          <Empty description="Bác sĩ chưa có lịch làm việc trong 30 ngày tới" />
        ))}
      {value.date &&
        (slots === null ? (
          <Spin />
        ) : slots.length === 0 ? (
          <Empty description="Không có khung giờ" />
        ) : (
          <>
            {morning.length > 0 && (
              <div>
                <Typography.Text type="secondary">Buổi sáng</Typography.Text>
                {renderSlots(morning)}
              </div>
            )}
            {afternoon.length > 0 && (
              <div>
                <Typography.Text type="secondary">Buổi chiều</Typography.Text>
                {renderSlots(afternoon)}
              </div>
            )}
          </>
        ))}
    </Space>
  );
}
