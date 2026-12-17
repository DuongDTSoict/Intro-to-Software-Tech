import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth';
import { ApptStatus, Role, Rules } from '../common/constants';
import { dateOnly, fromMinutes, slotDateTime, todayStr, toMinutes } from '../common/util';
import { NotifyService } from './notify.service';

@Injectable()
export class AppointmentService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  onModuleInit() {
    // Lịch hẹn quá ngày mà chưa tiếp nhận -> "Không đến" (do hệ thống thực hiện).
    this.markNoShows().catch(() => undefined);
    setInterval(() => this.markNoShows().catch(() => undefined), 60 * 60 * 1000).unref();
  }

  async markNoShows() {
    await this.prisma.appointment.updateMany({
      where: { status: ApptStatus.BOOKED, date: { lt: dateOnly(todayStr()) } },
      data: { status: ApptStatus.NO_SHOW },
    });
  }

  /** Khung giờ 15 phút sinh ra từ lịch làm việc của bác sĩ (QT2), trừ giờ đã có người đặt. */
  async slots(doctorId: number, date: string) {
    const day = dateOnly(date);
    const [schedules, booked] = await Promise.all([
      this.prisma.workSchedule.findMany({ where: { staffId: doctorId, date: day }, orderBy: { startTime: 'asc' } }),
      this.prisma.appointment.findMany({
        where: { doctorId, date: day, status: { not: ApptStatus.CANCELLED } },
        select: { slot: true },
      }),
    ]);
    const taken = new Set(booked.map((b) => b.slot));
    const now = new Date();
    const result: { slot: string; available: boolean }[] = [];
    for (const s of schedules) {
      for (let m = toMinutes(s.startTime); m + Rules.SLOT_MINUTES <= toMinutes(s.endTime); m += Rules.SLOT_MINUTES) {
        const slot = fromMinutes(m);
        result.push({ slot, available: !taken.has(slot) && slotDateTime(date, slot) > now });
      }
    }
    return result;
  }

  async book(user: AuthUser, input: { patientId: number; doctorId: number; date: string; slot: string; reason?: string }, silent = false) {
    const { patientId, doctorId, date, slot } = input;
    if (user.role === Role.PATIENT) await this.assertOwnsPatient(user, patientId);

    const doctor = await this.prisma.staff.findUnique({ where: { id: doctorId } });
    if (!doctor || !doctor.active || doctor.doctorType !== 'EXAM') throw new BadRequestException('Bác sĩ không hợp lệ');

    const all = await this.slots(doctorId, date);
    const s = all.find((x) => x.slot === slot);
    if (!s) throw new BadRequestException('Bác sĩ không làm việc vào khung giờ này');
    if (slotDateTime(date, slot) <= new Date()) throw new BadRequestException('Khung giờ đã qua');

    // Quy tắc 2: một hồ sơ chỉ có một lịch chưa khám cho mỗi chuyên khoa trong một ngày.
    const dup = await this.prisma.appointment.findFirst({
      where: {
        patientId,
        date: dateOnly(date),
        status: ApptStatus.BOOKED,
        doctor: { specialtyId: doctor.specialtyId },
      },
    });
    if (dup) throw new ConflictException('Hồ sơ này đã có lịch hẹn ở chuyên khoa này trong ngày');

    try {
      // Quy tắc 1: chỉ mục duy nhất (bác sĩ, ngày, khung giờ) quyết định ai đặt được.
      const appt = await this.prisma.appointment.create({
        data: { patientId, doctorId, date: dateOnly(date), slot, reason: input.reason },
        include: { doctor: { include: { specialty: true } }, patient: true },
      });
      await this.audit.log(user, 'CREATE', 'Appointment', appt.id, undefined, { patientId, doctorId, date, slot });
      if (!silent) void this.notify.booked(appt.id).catch(() => undefined);
      return appt;
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Khung giờ này vừa có người đặt. Vui lòng chọn giờ khác.');
      }
      throw e;
    }
  }

  async cancel(user: AuthUser, id: number, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Nhập lý do hủy');
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException('Không tìm thấy lịch hẹn');
    if (appt.status !== ApptStatus.BOOKED) throw new BadRequestException('Lịch hẹn không còn ở trạng thái đã đặt');
    if (user.role === Role.PATIENT) {
      await this.assertOwnsPatient(user, appt.patientId);
      const start = slotDateTime(appt.date.toISOString().slice(0, 10), appt.slot);
      // Quy tắc 3: bệnh nhân tự hủy trước giờ khám ít nhất 1 tiếng.
      if (start.getTime() - Date.now() < Rules.PATIENT_CANCEL_MIN_HOURS * 3600_000) {
        throw new ForbiddenException(`Chỉ tự hủy được trước giờ khám ít nhất ${Rules.PATIENT_CANCEL_MIN_HOURS} tiếng. Vui lòng liên hệ lễ tân.`);
      }
    }
    const updated = await this.prisma.appointment.update({
      where: { id },
      data: { status: ApptStatus.CANCELLED, cancelReason: reason.trim() },
    });
    await this.audit.log(user, 'CANCEL', 'Appointment', id, { status: appt.status }, { status: updated.status, reason });
    void this.notify.cancelled(id).catch(() => undefined);
    return updated;
  }

  /** LT2: đổi giờ = đặt lịch mới rồi hủy lịch cũ, trong cùng một giao dịch. */
  async reschedule(user: AuthUser, id: number, input: { doctorId: number; date: string; slot: string }) {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt || appt.status !== ApptStatus.BOOKED) throw new BadRequestException('Chỉ đổi được lịch đang ở trạng thái đã đặt');
    await this.prisma.appointment.update({
      where: { id },
      data: { status: ApptStatus.CANCELLED, cancelReason: `Đổi sang ${input.date} ${input.slot}` },
    });
    try {
      const fresh = await this.book(user, { patientId: appt.patientId, reason: appt.reason ?? undefined, ...input }, true);
      void this.notify.booked(fresh.id, 'RESCHEDULED').catch(() => undefined);
      return fresh;
    } catch (e) {
      await this.prisma.appointment.update({ where: { id }, data: { status: ApptStatus.BOOKED, cancelReason: null } });
      throw e;
    }
  }

  async assertOwnsPatient(user: AuthUser, patientId: number) {
    const p = await this.prisma.patient.findUnique({ where: { id: patientId } });
    if (!p || p.accountId !== user.accountId) throw new ForbiddenException('Bạn không có quyền với hồ sơ này');
    return p;
  }
}
