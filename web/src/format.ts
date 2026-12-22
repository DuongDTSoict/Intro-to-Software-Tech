import dayjs from 'dayjs';
import { useEffect, useRef } from 'react';

export const money = (n?: number | null) => `${(n ?? 0).toLocaleString('vi-VN')} đ`;
/** Số lẻ kiểu Việt Nam: 0.5 → "0,5". */
export const viNum = (n?: number | null) => (n === null || n === undefined ? '—' : String(+Number(n).toFixed(2)).replace('.', ','));
/**
 * Liều bác sĩ gõ tay: "0,5", "0.5", "1/2", "1 1/2". Không đọc được thì trả NaN (ô giữ số cũ).
 * InputNumber mặc định bỏ ký tự lạ rồi ghép phần còn lại: "1/2" viên thành 12 viên.
 */
export function parseDose(text?: string): number {
  const t = (text ?? '').trim().replace(',', '.');
  const f = /^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(t);
  if (f) return Number(f[3]) > 0 ? Number(f[1] ?? 0) + Number(f[2]) / Number(f[3]) : NaN;
  return /^\d+(\.\d*)?$|^\.\d+$/.test(t) ? Number(t) : NaN;
}
/** Cột ngày trả về nửa đêm UTC thì lấy nguyên ngày; mốc có giờ phải đổi sang giờ máy, cắt chuỗi thì 0h–7h sáng bị lùi một ngày. */
const dayOf = (d: string | Date) => (typeof d === 'string' && (d.length === 10 || d.endsWith('T00:00:00.000Z')) ? d.slice(0, 10) : d);
export const fmtDate = (d?: string | Date | null) => (d ? dayjs(dayOf(d)).format('DD/MM/YYYY') : '—');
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
/** "BN000001 · Nữ · 34 tuổi": hồ sơ thiếu giới tính hoặc ngày sinh thì bỏ phần đó, không để dấu chấm thừa. */
export const patientLine = (p: { code: string; gender?: string | null; dob?: string | null }) => [p.code, genderText(p.gender), ageText(p.dob)].filter(Boolean).join(' · ');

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

/** Câu liều tự sinh ở đầu ô cách dùng: "Ngày 2 lần, mỗi lần 1 viên". Giống rxUsage ở máy chủ (server/src/common/util.ts). */
const AUTO_DOSE = /^ngày\s+\d+\s+lần\s*,\s*mỗi lần\s+\d+(?:[.,]\d+)?\s*(?:viên|gói|chai|tuýp|ống|lọ|hộp|nhát xịt|nhát|ml|giọt)(?=$|[\s,.;:(–-])[\s,.;:–-]*/i;
/** Phần ghi chú bác sĩ tự gõ trong cách dùng (bỏ câu liều tự sinh). */
export const usageNote = (usage?: string | null) => (usage ?? '').trim().replace(AUTO_DOSE, '').replace(/^\(([^()]*)\)$/, '$1').trim();

/**
 * Chuỗi cách dùng đầy đủ để hiển thị trên đơn in, lịch sử khám và màn phát thuốc.
 * Liều luôn lấy từ liều/lần và số lần/ngày đã kê (khớp số lượng phát), không lấy từ câu chữ có thể đã cũ; ghi chú của bác sĩ để trong ngoặc.
 */
export function rxUsageText(it: any): string {
  const doseUnit = it.medicine?.doseUnit || it.medicine?.unit || '';
  const note = usageNote(it.usage);
  return `${`Ngày ${it.timesPerDay} lần, mỗi lần ${viNum(it.dosePerTime)} ${doseUnit}`.trim()}${note ? ` (${note})` : ''} · ${it.days} ngày`;
}
