import { useEffect, useRef, useState } from 'react';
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
  const [days, setDays] = useState<string[] | null>(null);
  const [slots, setSlots] = useState<{ slot: string; available: boolean }[] | null>(null);
  const doctorId = fixedDoctorId ?? value.doctorId;
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    if (fixedDoctorId) return;
    let alive = true;
    get('/catalog/specialties', { clinical: true })
      .then((res) => { if (alive) setSpecialties(res); })
      .catch(() => { if (alive) setSpecialties([]); });
    return () => { alive = false; };
  }, [fixedDoctorId]);

  useEffect(() => {
    if (fixedDoctorId || !value.specialtyId) return setDoctors([]);
    let alive = true;
    get('/catalog/doctors', { specialtyId: value.specialtyId })
      .then((res) => { if (alive) setDoctors(res); })
      .catch(() => { if (alive) setDoctors([]); });
    return () => { alive = false; };
  }, [value.specialtyId, fixedDoctorId]);

  useEffect(() => {
    if (!doctorId) {
      setDays(null);
      return;
    }
    let alive = true;
    setDays(null);
    get<string[]>(`/catalog/doctors/${doctorId}/days`)
      .then((d) => {
        if (!alive) return;
        setDays(d);
        const cur = valueRef.current;
        if (!cur.date || !d.includes(cur.date)) onChangeRef.current({ ...cur, doctorId, date: d[0], slot: undefined });
      })
      .catch(() => { if (alive) setDays([]); });
    return () => { alive = false; };
  }, [doctorId]);

  useEffect(() => {
    if (!doctorId || !value.date) return setSlots(null);
    let alive = true;
    setSlots(null);
    get(`/catalog/doctors/${doctorId}/slots`, { date: value.date })
      .then((res) => { if (alive) setSlots(res); })
      .catch(() => { if (alive) setSlots([]); });
    return () => { alive = false; };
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
    <Space orientation="vertical" style={{ width: '100%' }} size="middle">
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
        (days === null ? (
          <Spin />
        ) : days.length ? (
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
          <Empty description="Bác sĩ chưa có lịch làm việc trong thời gian tới" />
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
