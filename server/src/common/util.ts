import { BadRequestException } from '@nestjs/common';

const pad = (n: number) => String(n).padStart(2, '0');

/** Ngày hôm nay theo giờ máy chủ, dạng YYYY-MM-DD. */
export function todayStr(d = new Date()): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function parseYmd(s: string): [number, number, number] {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new BadRequestException('Ngày không hợp lệ (YYYY-MM-DD)');
  const [y, mo, d] = s.split('-').map(Number);
  const check = new Date(Date.UTC(y, mo - 1, d));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== mo - 1 || check.getUTCDate() !== d) {
    throw new BadRequestException('Ngày không tồn tại trên lịch');
  }
  return [y, mo, d];
}

/** Đầu ngày (00:00:00.000) theo giờ cục bộ của máy chủ, khớp todayStr(). */
export function localDayStart(s: string): Date {
  const [y, mo, d] = parseYmd(s);
  return new Date(y, mo - 1, d, 0, 0, 0, 0);
}

/** Đầu ngày kế tiếp (00:00:00.000) theo giờ cục bộ của máy chủ (dùng làm cận trên exclusive). */
export function localDayEndExclusive(s: string): Date {
  const [y, mo, d] = parseYmd(s);
  return new Date(y, mo - 1, d + 1, 0, 0, 0, 0);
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
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function fromMinutes(min: number): string {
  return `${pad(Math.floor(min / 60))}:${pad(min % 60)}`;
}

/** Thời điểm cục bộ của một khung giờ trong ngày. */
export function slotDateTime(date: string, slot: string): Date {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = slot.split(':').map(Number);
  return new Date(y, mo - 1, d, h, mi);
}

export function required<T>(value: T | undefined | null, message: string): T {
  if (value === undefined || value === null || (typeof value === 'string' && value.trim() === '')) {
    throw new BadRequestException(message);
  }
  return value;
}

export function toInt(v: unknown, name: string): number {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new BadRequestException(`${name} không hợp lệ`);
  return n;
}

export function nonNegInt(v: unknown, name: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n < 0) {
    throw new BadRequestException(`${name} phải là số nguyên không âm`);
  }
  return n;
}

export function posInt(v: unknown, name: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) {
    throw new BadRequestException(`${name} phải là số nguyên dương`);
  }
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
