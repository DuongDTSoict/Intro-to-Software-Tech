import { useEffect, useMemo, useRef, useState } from 'react';
import { Select } from 'antd';
import { get } from '../api';
import { fmtDate } from '../format';

/** Tìm hồ sơ theo mã, tên hoặc số điện thoại (LT1). */
export default function PatientSelect({
  value,
  onChange,
  style,
  selectedPatient,
}: {
  value?: number;
  onChange: (id: number, p: any) => void;
  style?: React.CSSProperties;
  selectedPatient?: any;
}) {
  const [options, setOptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<number>(0);
  const reqRef = useRef(0);

  const search = (q: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      const req = ++reqRef.current;
      setLoading(true);
      try {
        const res = await get('/reception/patients', { q });
        if (req === reqRef.current) setOptions(res);
      } catch {
        if (req === reqRef.current) setOptions([]);
      } finally {
        if (req === reqRef.current) setLoading(false);
      }
    }, 250);
  };
  useEffect(() => {
    search('');
    return () => window.clearTimeout(timer.current);
  }, []);

  const merged = useMemo(() => {
    if (!selectedPatient?.id || options.some((o) => o.id === selectedPatient.id)) return options;
    return [selectedPatient, ...options];
  }, [options, selectedPatient]);

  return (
    <Select
      showSearch
      allowClear
      style={{ width: '100%', ...style }}
      value={value}
      placeholder="Tìm theo mã hồ sơ, tên hoặc số điện thoại"
      filterOption={false}
      onSearch={search}
      loading={loading}
      onChange={(id) => onChange(id, merged.find((o) => o.id === id))}
      options={merged.map((p) => ({
        value: p.id,
        label: `${p.code} · ${p.fullName} · ${p.phone ?? ''} · ${fmtDate(p.dob)}`,
      }))}
    />
  );
}
