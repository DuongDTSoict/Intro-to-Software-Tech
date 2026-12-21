import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException, OnModuleInit } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth';
import { ApptStatus, Role, Rules } from '../common/constants';
import { lockRow } from '../common/db-locks';
import { dateOnly, fromMinutes, reqStr, slotDateTime, todayStr, toMinutes } from '../common/util';
import { NotifyService } from './notify.service';

@Injectable()
export class AppointmentService implements OnModuleInit {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly notify: NotifyService,
  ) {}

  onModuleInit() {
    this.markNoShows().catch(() => undefined);
    setInterval(() => this.markNoShows().catch(() => undefined), 60 * 60 * 1000).unref();
  }

  async markNoShows() {
    await this.prisma.appointment.updateMany({
      where: { status: ApptStatus.BOOKED, date: { lt: dateOnly(todayStr()) } },
      data: { status: ApptStatus.NO_SHOW },
    });
  }

  /** Khung giờ 15 phút sinh ra từ lịch làm việc đang hoạt động của bác sĩ (QT2), trừ giờ đã có người đặt. */
  async slots(doctorId: number, date: string, db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const day = dateOnly(date);
    const [schedules, booked] = await Promise.all([
      db.workSchedule.findMany({ where: { staffId: doctorId, date: day, room: { status: 'ACTIVE' } }, orderBy: { startTime: 'asc' } }),
      db.appointment.findMany({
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

  /** Tạo lịch hẹn bên trong một transaction (khóa Patient chống vượt Quy tắc 2 song song). */
  async bookTx(tx: Prisma.TransactionClient, user: AuthUser, input: { patientId: number; doctorId: number; date: string; slot: string; reason?: string }) {
    const { patientId, doctorId, date, slot } = input;
    await lockRow(tx, 'Patient', patientId);

    if (user.role === Role.PATIENT) {
      const p = await tx.patient.findUnique({ where: { id: patientId } });
      if (!p || p.accountId !== user.accountId) throw new ForbiddenException('Bạn không có quyền với hồ sơ này');
    }

    const doctor = await tx.staff.findUnique({ where: { id: doctorId }, include: { account: { select: { status: true } } } });
    if (!doctor || !doctor.active || doctor.doctorType !== 'EXAM' || doctor.account.status !== 'ACTIVE') {
      throw new BadRequestException('Bác sĩ không hợp lệ hoặc đã ngừng hoạt động');
    }

    const all = await this.slots(doctorId, date, tx);
    const s = all.find((x) => x.slot === slot);
    if (!s) throw new BadRequestException('Bác sĩ không làm việc vào khung giờ này');
    if (slotDateTime(date, slot) <= new Date()) throw new BadRequestException('Khung giờ đã qua');

    // Quy tắc 2: một hồ sơ chỉ có một lịch chưa khám cho mỗi chuyên khoa trong một ngày.
    const dup = await tx.appointment.findFirst({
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
      return await tx.appointment.create({
        data: { patientId, doctorId, date: dateOnly(date), slot, reason: input.reason },
        include: { doctor: { include: { specialty: true } }, patient: true },
      });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new ConflictException('Khung giờ này vừa có người đặt. Vui lòng chọn giờ khác.');
      }
      throw e;
    }
  }

  async afterBooked(user: AuthUser, apptId: number, payload: { patientId: number; doctorId: number; date: string; slot: string }, kind: 'BOOKED' | 'RESCHEDULED' = 'BOOKED', silent = false) {
    await this.audit.log(user, kind === 'RESCHEDULED' ? 'RESCHEDULE' : 'CREATE', 'Appointment', apptId, undefined, payload);
    if (!silent) void this.notify.booked(apptId, kind).catch(() => undefined);
  }

  async book(user: AuthUser, input: { patientId: number; doctorId: number; date: string; slot: string; reason?: string }, silent = false) {
    const appt = await this.prisma.$transaction((tx) => this.bookTx(tx, user, input));
    await this.afterBooked(user, appt.id, { patientId: input.patientId, doctorId: input.doctorId, date: input.date, slot: input.slot }, 'BOOKED', silent);
    return appt;
  }

  async cancel(user: AuthUser, id: number, reason: string) {
    const cleanReason = reqStr(reason, 'Nhập lý do hủy', 500);
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException('Không tìm thấy lịch hẹn');
    if (appt.status !== ApptStatus.BOOKED) throw new BadRequestException('Lịch hẹn không còn ở trạng thái đã đặt');
    if (user.role === Role.PATIENT) {
      await this.assertOwnsPatient(user, appt.patientId);
      const start = slotDateTime(appt.date.toISOString().slice(0, 10), appt.slot);
      if (start.getTime() - Date.now() < Rules.PATIENT_CANCEL_MIN_HOURS * 3600_000) {
        throw new ForbiddenException(`Chỉ tự hủy được trước giờ khám ít nhất ${Rules.PATIENT_CANCEL_MIN_HOURS} tiếng. Vui lòng liên hệ lễ tân.`);
      }
    }
    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Appointment', id);
      const claimed = await tx.appointment.updateMany({
        where: { id, status: ApptStatus.BOOKED },
        data: { status: ApptStatus.CANCELLED, cancelReason: cleanReason },
      });
      if (claimed.count === 0) throw new BadRequestException('Lịch hẹn không còn ở trạng thái đã đặt');
      return tx.appointment.findUniqueOrThrow({ where: { id } });
    });
    await this.audit.log(user, 'CANCEL', 'Appointment', id, { status: appt.status }, { status: updated.status, reason: cleanReason });
    void this.notify.cancelled(id).catch(() => undefined);
    return updated;
  }

  /** LT2: đổi giờ = hủy lịch cũ và đặt lịch mới trong CÙNG một giao dịch để không bao giờ mất lịch cũ khi lỗi. */
  async reschedule(user: AuthUser, id: number, input: { doctorId: number; date: string; slot: string }) {
    const pre = await this.prisma.appointment.findUnique({ where: { id }, select: { id: true, patientId: true } });
    if (!pre) throw new NotFoundException('Không tìm thấy lịch hẹn');
    const fresh = await this.prisma.$transaction(async (tx) => {
      // Khóa theo thứ tự toàn cục: Patient -> Appointment.
      await lockRow(tx, 'Patient', pre.patientId);
      await lockRow(tx, 'Appointment', id);
      const appt = await tx.appointment.findUnique({ where: { id } });
      if (!appt || appt.status !== ApptStatus.BOOKED) throw new BadRequestException('Chỉ đổi được lịch đang ở trạng thái đã đặt');
      await tx.appointment.update({
        where: { id },
        data: { status: ApptStatus.CANCELLED, cancelReason: `Đổi sang ${input.date} ${input.slot}` },
      });
      return this.bookTx(tx, user, { patientId: appt.patientId, reason: appt.reason ?? undefined, ...input });
    });
    await this.afterBooked(user, fresh.id, { patientId: fresh.patientId, doctorId: input.doctorId, date: input.date, slot: input.slot }, 'RESCHEDULED', false);
    return fresh;
  }

  async assertOwnsPatient(user: AuthUser, patientId: number) {
    const p = await this.prisma.patient.findUnique({ where: { id: patientId } });
    if (!p || p.accountId !== user.accountId) throw new ForbiddenException('Bạn không có quyền với hồ sơ này');
    return p;
  }
}
