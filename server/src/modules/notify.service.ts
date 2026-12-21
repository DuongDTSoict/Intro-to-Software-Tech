import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { MailService, mailLayout } from '../common/mail.service';
import { ApptStatus } from '../common/constants';
import { dateOnly, escapeHtml, slotDateTime, todayStr } from '../common/util';

const REMIND_BEFORE_MS = 24 * 3600_000;

/** HT1 Thông báo, nhắc lịch: email khi đặt, đổi, hủy lịch và nhắc trước giờ khám 24 giờ. */
@Injectable()
export class NotifyService implements OnModuleInit {
  private readonly log = new Logger('Notify');
  constructor(
    private readonly prisma: PrismaService,
    private readonly mail: MailService,
  ) {}

  onModuleInit() {
    const run = () => this.sendReminders().catch((e) => this.log.warn(`Nhắc lịch lỗi: ${e.message}`));
    setTimeout(run, 5000).unref();
    setInterval(run, 10 * 60 * 1000).unref();
  }

  private async load(id: number) {
    return this.prisma.appointment.findUnique({
      where: { id },
      include: { patient: { include: { account: true } }, doctor: { include: { specialty: true } } },
    });
  }

  private details(a: NonNullable<Awaited<ReturnType<NotifyService['load']>>>) {
    const date = a.date.toISOString().slice(0, 10).split('-').reverse().join('/');
    const patientName = escapeHtml(a.patient.fullName);
    const patientCode = escapeHtml(a.patient.code);
    const slot = escapeHtml(a.slot);
    const doctorTitle = escapeHtml(a.doctor.title ?? 'BS');
    const doctorName = escapeHtml(a.doctor.fullName);
    const specialtyName = escapeHtml(a.doctor.specialty?.name ?? '');
    return `
      <table style="border-collapse:collapse;font-size:14px">
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Mã lịch hẹn</td><td><b>LH${String(a.id).padStart(6, '0')}</b></td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Người khám</td><td>${patientName} (${patientCode})</td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Thời gian</td><td><b>${slot} ngày ${date}</b></td></tr>
        <tr><td style="padding:4px 12px 4px 0;color:#64748b">Bác sĩ</td><td>${doctorTitle} ${doctorName} · ${specialtyName}</td></tr>
      </table>`;
  }

  /** Hồ sơ không có tài khoản (khách lễ tân lập) thì không có email để gửi. */
  private recipient(a: { patient: { account: { email: string } | null } }) {
    return a.patient.account?.email ?? null;
  }

  async booked(id: number, kind: 'BOOKED' | 'RESCHEDULED' = 'BOOKED') {
    const a = await this.load(id);
    const to = a && this.recipient(a);
    if (!a || !to) return;
    const title = kind === 'BOOKED' ? 'Đặt lịch khám thành công' : 'Lịch khám đã được đổi';
    await this.mail.send(
      kind,
      to,
      `${title} - ${a.slot} ${a.date.toISOString().slice(0, 10).split('-').reverse().join('/')}`,
      mailLayout(title, `${this.details(a)}<p>Vui lòng đến trước giờ hẹn 10 phút. Đến muộn quá 15 phút sẽ được xếp chung với khách đến trực tiếp. Bạn có thể tự hủy lịch trên web trước giờ khám ít nhất 1 tiếng.</p>`),
    );
    // Đặt trong vòng 24 giờ: email xác nhận đã thay cho email nhắc.
    if (slotDateTime(a.date.toISOString().slice(0, 10), a.slot).getTime() - Date.now() < REMIND_BEFORE_MS) {
      await this.prisma.appointment.update({ where: { id }, data: { remindedAt: new Date() } });
    }
  }

  async cancelled(id: number) {
    const a = await this.load(id);
    const to = a && this.recipient(a);
    if (!a || !to) return;
    await this.mail.send(
      'CANCELLED',
      to,
      `Lịch khám LH${String(a.id).padStart(6, '0')} đã hủy`,
      mailLayout('Lịch khám đã hủy', `${this.details(a)}<p>Lý do: ${escapeHtml(a.cancelReason ?? '—')}</p><p>Bạn có thể đặt lịch mới bất cứ lúc nào trên web.</p>`),
    );
  }

  async sendReminders() {
    const now = Date.now();
    const candidates = await this.prisma.appointment.findMany({
      where: {
        status: ApptStatus.BOOKED,
        remindedAt: null,
        date: { gte: dateOnly(todayStr()), lte: new Date(now + 2 * 86400_000) },
      },
      select: { id: true, date: true, slot: true },
    });
    let sent = 0;
    for (const c of candidates) {
      const start = slotDateTime(c.date.toISOString().slice(0, 10), c.slot).getTime();
      if (start <= now || start - now > REMIND_BEFORE_MS) continue;
      // Đánh dấu trước rồi mới gửi: nhiều tiến trình chạy cùng lúc cũng chỉ gửi một lần.
      const claimed = await this.prisma.appointment.updateMany({ where: { id: c.id, remindedAt: null }, data: { remindedAt: new Date() } });
      if (!claimed.count) continue;
      const a = await this.load(c.id);
      const to = a && this.recipient(a);
      if (!a || !to) continue;
      await this.mail.send('REMINDER', to, `Nhắc lịch khám lúc ${a.slot} ngày ${a.date.toISOString().slice(0, 10).split('-').reverse().join('/')}`, mailLayout('Nhắc lịch khám', `${this.details(a)}<p>Hẹn gặp bạn tại phòng khám. Nếu không đến được, vui lòng hủy lịch để nhường khung giờ cho người khác.</p>`));
      sent++;
    }
    if (sent) this.log.log(`Đã gửi ${sent} email nhắc lịch`);
    return sent;
  }
}
