import { useEffect, useRef, useState } from 'react';
import { Select } from 'antd';
import { get } from '../api';
import { fmtDate } from '../format';

/** Tìm hồ sơ theo mã, tên hoặc số điện thoại (LT1). */
export default function PatientSelect({ value, onChange, style }: { value?: number; onChange: (id: number, p: any) => void; style?: React.CSSProperties }) {
  const [options, setOptions] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const timer = useRef<number>(0);

  const search = (q: string) => {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(async () => {
      setLoading(true);
      setOptions(await get('/reception/patients', { q }));
      setLoading(false);
    }, 250);
  };
  useEffect(() => search(''), []);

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
      onChange={(id) => onChange(id, options.find((o) => o.id === id))}
      options={options.map((p) => ({
        value: p.id,
        label: `${p.code} · ${p.fullName} · ${p.phone ?? ''} · ${fmtDate(p.dob)}`,
      }))}
    />
  );
}
