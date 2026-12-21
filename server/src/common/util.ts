import { BadRequestException } from '@nestjs/common';

const pad = (n: number) => String(n).padStart(2, '0');
export const VN_OFFSET_MS = 7 * 3600_000;
export const INT_MAX = 2_147_483_647;
export const INT_MIN = -2_147_483_648;

/** Ngày hôm nay theo giờ Việt Nam (GMT+7), dạng YYYY-MM-DD (độc lập múi giờ OS). */
export function todayStr(d = new Date()): string {
  const vn = new Date(d.getTime() + VN_OFFSET_MS);
  return `${vn.getUTCFullYear()}-${pad(vn.getUTCMonth() + 1)}-${pad(vn.getUTCDate())}`;
}

export function parseYmd(s: string): [number, number, number] {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BadRequestException('Ngày không hợp lệ (YYYY-MM-DD)');
  const [y, mo, d] = s.split('-').map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new BadRequestException('Ngày không tồn tại trên lịch');
  }
  return [y, mo, d];
}

export function parseHhMm(hhmm: unknown, label = 'Giờ'): [number, number] {
  if (typeof hhmm !== 'string' || !/^([01]\d|2[0-3]):([0-5]\d)$/.test(hhmm)) {
    throw new BadRequestException(`${label} không hợp lệ (HH:MM)`);
  }
  const [h, m] = hhmm.split(':').map(Number);
  return [h, m];
}

/** Đầu ngày (00:00:00.000) theo giờ Việt Nam (GMT+7), khớp todayStr(). */
export function localDayStart(s: string): Date {
  const [y, mo, d] = parseYmd(s);
  return new Date(Date.UTC(y, mo - 1, d, 0, 0, 0, 0) - VN_OFFSET_MS);
}

/** Đầu ngày kế tiếp (00:00:00.000) theo giờ Việt Nam (GMT+7) — cận trên exclusive. */
export function localDayEndExclusive(s: string): Date {
  const [y, mo, d] = parseYmd(s);
  return new Date(Date.UTC(y, mo - 1, d + 1, 0, 0, 0, 0) - VN_OFFSET_MS);
}

/** Cột @db.Date: lưu nửa đêm UTC của ngày đó. */
export function dateOnly(s: string): Date {
  const [y, mo, d] = parseYmd(s);
  return new Date(Date.UTC(y, mo - 1, d));
}

export function dateToStr(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function toMinutes(hhmm: string): number {
  const [h, m] = parseHhMm(hhmm);
  return h * 60 + m;
}

export function fromMinutes(min: number): string {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

/** Thời điểm theo giờ Việt Nam (GMT+7) của một khung giờ trong ngày. */
export function slotDateTime(date: string, slot: string): Date {
  const [y, mo, d] = parseYmd(date);
  const [h, mi] = parseHhMm(slot, 'Khung giờ');
  return new Date(Date.UTC(y, mo - 1, d, h, mi, 0, 0) - VN_OFFSET_MS);
}

export function required<T>(value: T | undefined | null, message: string): T {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    throw new BadRequestException(message);
  }
  return value;
}

export function reqStr(value: unknown, message: string, maxLen = 2000): string {
  if (typeof value !== 'string') throw new BadRequestException(message);
  const s = value.trim();
  if (!s) throw new BadRequestException(message);
  if (s.length > maxLen) throw new BadRequestException(`Nội dung vượt quá ${maxLen} ký tự`);
  return s;
}

export function optStr(value: unknown, maxLen = 2000): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new BadRequestException('Giá trị văn bản không hợp lệ');
  const s = value.trim();
  if (!s) return null;
  if (s.length > maxLen) throw new BadRequestException(`Nội dung vượt quá ${maxLen} ký tự`);
  return s;
}

export function reqArr<T = unknown>(value: unknown, message: string): T[] {
  if (!Array.isArray(value)) throw new BadRequestException(message);
  return value as T[];
}

export function safeJsonParse<T>(raw: string | null | undefined, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function parseStrictInt(v: unknown, name: string): number {
  if (typeof v === 'boolean' || typeof v === 'object' || v === null || v === undefined || v === '') {
    throw new BadRequestException(`${name} không hợp lệ`);
  }
  if (typeof v === 'string' && !v.trim()) throw new BadRequestException(`${name} không hợp lệ`);
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < INT_MIN || n > INT_MAX) {
    throw new BadRequestException(`${name} phải là số nguyên hợp lệ`);
  }
  return n;
}

export function toInt(v: unknown, name: string): number {
  return parseStrictInt(v, name);
}

export function nonNegInt(v: unknown, name: string): number {
  const n = parseStrictInt(v, name);
  if (n < 0) throw new BadRequestException(`${name} phải là số nguyên không âm`);
  return n;
}

export function posInt(v: unknown, name: string): number {
  const n = parseStrictInt(v, name);
  if (n <= 0) throw new BadRequestException(`${name} phải là số nguyên dương`);
  return n;
}

/**
 * Số lượng đơn vị bán cần cho một dòng đơn thuốc.
 * Thuốc một liều/đơn vị (viên, gói, ống): liều × lần/ngày × số ngày.
 * Thuốc đa liều (lọ xịt, chai siro, lọ nhỏ): tổng số liều chia cho số liều trong một đơn vị bán, làm tròn lên.
 */
export function rxQuantity(dosePerTime: number, timesPerDay: number, days: number, dosesPerUnit?: number | null): number {
  const total = dosePerTime * timesPerDay * days;
  const per = dosesPerUnit && dosesPerUnit > 0 ? dosesPerUnit : 1;
  return Math.max(1, Math.ceil(total / per - 1e-9));
}

/** Escape ký tự đặc biệt khi nhúng chuỗi người dùng vào HTML email. */
export function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
