import dayjs from 'dayjs';
import { useEffect, useRef } from 'react';

export const money = (n?: number | null) => `${(n ?? 0).toLocaleString('vi-VN')} đ`;
export const fmtDate = (d?: string | Date | null) => (d ? dayjs(typeof d === 'string' ? d.slice(0, 10) : d).format('DD/MM/YYYY') : '—');
export const fmtDateTime = (d?: string | Date | null) => (d ? dayjs(d).format('HH:mm DD/MM/YYYY') : '—');
export const fmtTime = (d?: string | Date | null) => (d ? dayjs(d).format('HH:mm') : '—');
export const today = () => dayjs().format('YYYY-MM-DD');
export const age = (dob?: string | null) => (dob ? dayjs().diff(dayjs(dob.slice(0, 10)), 'year') : null);
export const ageText = (dob?: string | null) => {
  if (!dob) return '';
  const months = dayjs().diff(dayjs(dob.slice(0, 10)), 'month');
  return months < 72 ? `${months} tháng` : `${Math.floor(months / 12)} tuổi`;
};
export const genderText = (g?: string | null) => ({ NAM: 'Nam', NU: 'Nữ', KHAC: 'Khác' })[g ?? ''] ?? '';

/** Tự tải lại dữ liệu định kỳ (hàng đợi, đơn chờ phát). */
export function useInterval(fn: () => void, ms: number) {
  const saved = useRef(fn);
  saved.current = fn;
  useEffect(() => {
    const id = window.setInterval(() => saved.current(), ms);
    return () => window.clearInterval(id);
  }, [ms]);
}

/** Số lượng đơn vị bán cho một dòng đơn thuốc (giống máy chủ). Thuốc đa liều quy tổng số liều ra lọ, chai. */
export function rxQuantity(dosePerTime: number, timesPerDay: number, days: number, dosesPerUnit?: number | null): number {
  const total = (dosePerTime || 0) * (timesPerDay || 0) * (days || 0);
  const per = dosesPerUnit && dosesPerUnit > 0 ? dosesPerUnit : 1;
  return Math.max(1, Math.ceil(total / per - 1e-9));
}

/**
 * Chuỗi cách dùng đầy đủ để hiển thị trên đơn in, lịch sử khám và màn phát thuốc.
 * Luôn bao gồm liều/lần & số lần/ngày (đặc biệt quan trọng với thuốc đa liều), tránh mất liều khi bác sĩ gõ ghi chú tự do.
 */
export function rxUsageText(it: any): string {
  const doseUnit = it.medicine?.doseUnit || it.medicine?.unit || '';
  const base = `Ngày ${it.timesPerDay} lần, mỗi lần ${it.dosePerTime} ${doseUnit}`.trim();
  const custom = typeof it.usage === 'string' ? it.usage.trim() : '';
  const isDefault = !custom || /^Ngày\s+\d+\s+lần/i.test(custom);
  const detail = isDefault ? (custom || base) : `${base} (${custom})`;
  return `${detail} · ${it.days} ngày`;
}
