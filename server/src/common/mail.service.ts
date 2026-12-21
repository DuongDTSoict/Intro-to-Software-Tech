import { Injectable, Logger } from '@nestjs/common';
import * as nodemailer from 'nodemailer';
import { PrismaService } from './prisma.service';

/**
 * Gửi email qua SMTP (Nodemailer). Chưa cấu hình SMTP_HOST thì email được lưu vào bảng EmailLog
 * với trạng thái LOGGED để quản trị viên xem, luồng nghiệp vụ vẫn chạy bình thường.
 */
@Injectable()
export class MailService {
  private readonly log = new Logger('Mail');
  private transporter: nodemailer.Transporter | null = null;

  get configured() {
    return !!process.env.SMTP_HOST;
  }

  private getTransport() {
    if (!this.configured) return null;
    this.transporter ??= nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: Number(process.env.SMTP_PORT) === 465,
      auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      connectionTimeout: 10_000,
      greetingTimeout: 10_000,
      socketTimeout: 15_000,
    });
    return this.transporter;
  }

  constructor(private readonly prisma: PrismaService) {}

  async send(kind: string, to: string, subject: string, html: string) {
    const t = this.getTransport();
    let status = 'LOGGED';
    let error: string | null = null;
    if (t) {
      try {
        await t.sendMail({ from: process.env.MAIL_FROM || process.env.SMTP_USER, to, subject, html });
        status = 'SENT';
      } catch (e: any) {
        status = 'FAILED';
        error = String(e?.message ?? e).slice(0, 1000);
        this.log.warn(`Gửi email thất bại tới ${to}: ${error}`);
      }
    }
    // Ẩn mã OTP 6 số khi ghi vào bảng EmailLog để quản trị không xem được mã thật.
    const logSubject = kind === 'OTP' ? subject.replace(/\b\d{6}\b/g, '••••••') : subject;
    const logBody = kind === 'OTP' ? html.replace(/\b\d{6}\b/g, '••••••') : html;
    await this.prisma.emailLog.create({ data: { kind, to, subject: logSubject, body: logBody, status, error } });
    return status;
  }
}

export const mailLayout = (title: string, body: string) => `
<div style="font-family:Segoe UI,Arial,sans-serif;max-width:560px;margin:auto;border:1px solid #e5e7eb;border-radius:10px;overflow:hidden">
  <div style="background:#0f766e;color:#fff;padding:14px 20px;font-weight:600">Phòng khám Tai Mũi Họng Việt Tâm</div>
  <div style="padding:20px;color:#111">
    <h2 style="margin:0 0 12px;font-size:18px">${title}</h2>
    ${body}
  </div>
  <div style="padding:12px 20px;background:#f8fafc;color:#64748b;font-size:12px">Phòng khám Tai Mũi Họng Việt Tâm · Số 96 Võ Thị Sáu, Phường Bạch Mai, Hà Nội · Hotline: 1900 6868<br>Email tự động, vui lòng không trả lời.</div>
</div>`;
