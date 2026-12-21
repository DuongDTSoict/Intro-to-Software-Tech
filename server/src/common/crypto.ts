import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import * as crypto from 'crypto';
import { map } from 'rxjs';

/**
 * Mã hóa khi lưu (yêu cầu phi chức năng "Bảo mật dữ liệu"): số định danh và tệp kết quả cận lâm sàng.
 * AES-256-GCM, khóa lấy từ DATA_KEY trong .env (không nằm trong mã nguồn).
 */
let cachedKey: Buffer | null = null;
function key(): Buffer {
  if (cachedKey) return cachedKey;
  const raw = process.env.DATA_KEY;
  if (!raw) {
    if (process.env.NODE_ENV === 'production') {
      throw new Error('DATA_KEY bắt buộc phải cấu hình khi chạy môi trường production.');
    }
    console.warn('[crypto] Chưa đặt DATA_KEY trong .env — đang dùng khóa phát triển, KHÔNG dùng cho dữ liệu thật.');
  }
  const fallback = ['dev-data-key', 'chi-dung-khi-phat-trien'].join('-');
  cachedKey = crypto.createHash('sha256').update(raw || fallback).digest();
  return cachedKey;
}

const PREFIX = 'enc:v1:';
/** Giá trị thay thế khi không giải mã được (DATA_KEY khác lúc lưu). */
export const UNREADABLE = '[không giải mã được]';

export function encryptText(plain: string | null | undefined): string | null {
  if (plain === null || plain === undefined || plain === '') return null;
  if (plain.startsWith(PREFIX)) return plain;
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(plain, 'utf8'), c.final()]);
  return PREFIX + [iv, c.getAuthTag(), data].map((b) => b.toString('base64')).join(':');
}

export function decryptText(value: string | null | undefined): string | null {
  if (!value || !value.startsWith(PREFIX)) return value ?? null;
  try {
    const [iv, tag, data] = value.slice(PREFIX.length).split(':').map((s) => Buffer.from(s, 'base64'));
    const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(data), d.final()]).toString('utf8');
  } catch {
    return UNREADABLE;
  }
}

const FILE_MAGIC = Buffer.from('ENC1');

export function encryptBuffer(buf: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([c.update(buf), c.final()]);
  return Buffer.concat([FILE_MAGIC, iv, c.getAuthTag(), data]);
}

export function decryptBuffer(buf: Buffer): Buffer {
  if (!buf.subarray(0, 4).equals(FILE_MAGIC)) return buf; // tệp cũ chưa mã hóa
  const iv = buf.subarray(4, 16);
  const tag = buf.subarray(16, 32);
  const d = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  d.setAuthTag(tag);
  return Buffer.concat([d.update(buf.subarray(32)), d.final()]);
}

/** Các trường được mã hóa trong cơ sở dữ liệu; giải mã ở một chỗ trước khi trả về API. */
const ENCRYPTED_FIELDS = new Set(['nationalId']);

function walk(v: any, depth = 0): any {
  if (v === null || typeof v !== 'object' || depth > 12) return v;
  if (v instanceof Date || Buffer.isBuffer(v)) return v;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) v[i] = walk(v[i], depth + 1);
    return v;
  }
  for (const k of Object.keys(v)) {
    if (ENCRYPTED_FIELDS.has(k) && typeof v[k] === 'string') v[k] = decryptText(v[k]);
    else v[k] = walk(v[k], depth + 1);
  }
  return v;
}

@Injectable()
export class DecryptInterceptor implements NestInterceptor {
  intercept(_ctx: ExecutionContext, next: CallHandler) {
    return next.handle().pipe(map((data) => walk(data)));
  }
}
