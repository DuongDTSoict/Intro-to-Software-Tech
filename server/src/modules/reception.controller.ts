import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { ApptStatus, InvoiceStatus, Priority, Role, Rules, VisitStatus } from '../common/constants';
import { dateOnly, required, slotDateTime, todayStr, toMinutes } from '../common/util';
import { AppointmentService } from './appointment.service';
import { QueueService } from './queue.service';
import { BillingService, invoiceInclude } from './billing.service';
import { patientData } from './patient.controller';
import { nextPatientCode } from './auth.controller';

@Roles(Role.RECEPTIONIST, Role.ADMIN)
@Controller('reception')
export class ReceptionController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appts: AppointmentService,
    private readonly queue: QueueService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
  ) {}

  // ---------- LT1 Tra cứu và lập hồ sơ ----------
  @Get('patients')
  patients(@Query('q') q = '') {
    const s = q.trim();
    return this.prisma.patient.findMany({
      where: s ? { OR: [{ code: { contains: s } }, { fullName: { contains: s } }, { phone: { contains: s } }] } : undefined,
      orderBy: { id: 'desc' },
      take: 50,
    });
  }

  @Get('patients/:id')
  async patient(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const p = await this.prisma.patient.findUnique({ where: { id } });
    if (!p) throw new NotFoundException();
    await this.audit.log(user, 'VIEW', 'Patient', id, undefined, { patient: `${p.code} · ${p.fullName}` });
    return p;
  }

  @Post('patients')
  async createPatient(@CurrentUser() user: AuthUser, @Body() body: any) {
    required(body.fullName, 'Nhập họ tên');
    const p = await this.prisma.patient.create({ data: { ...patientData(body), fullName: body.fullName, code: await nextPatientCode(this.prisma) } });
    await this.audit.log(user, 'CREATE', 'Patient', p.id, undefined, p);
    return p;
  }

  @Put('patients/:id')
  async updatePatient(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.patient.findUniqueOrThrow({ where: { id } });
    const p = await this.prisma.patient.update({ where: { id }, data: patientData(body) });
    await this.audit.log(user, 'UPDATE', 'Patient', id, before, p);
    return p;
  }

  // ---------- LT2 Quản lý lịch hẹn ----------
  @Get('appointments')
  async appointments(@Query('date') date = todayStr(), @Query('doctorId') doctorId?: string) {
    await this.appts.markNoShows();
    return this.prisma.appointment.findMany({
      where: { date: dateOnly(date), ...(doctorId ? { doctorId: Number(doctorId) } : {}) },
      include: { patient: true, doctor: { include: { specialty: true } }, visits: { select: { id: true, status: true, queueNo: true } } },
      orderBy: [{ slot: 'asc' }],
    });
  }

  @Post('appointments')
  book(@CurrentUser() user: AuthUser, @Body() body: any) {
    return this.appts.book(user, { patientId: Number(body.patientId), doctorId: Number(body.doctorId), date: body.date, slot: body.slot, reason: body.reason });
  }

  @Post('appointments/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.appts.cancel(user, id, body.reason);
  }

  @Post('appointments/:id/reschedule')
  reschedule(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.appts.reschedule(user, id, { doctorId: Number(body.doctorId), date: body.date, slot: body.slot });
  }

  /** Quy tắc 6: lịch bị ảnh hưởng khi bác sĩ không còn lịch làm việc ở khung giờ đó -> cần lễ tân liên hệ đổi. */
  @Get('appointments-affected')
  async affected() {
    const list = await this.prisma.appointment.findMany({
      where: { status: ApptStatus.BOOKED, date: { gte: dateOnly(todayStr()) } },
      include: { patient: true, doctor: { include: { specialty: true } } },
      orderBy: [{ date: 'asc' }, { slot: 'asc' }],
    });
    const out: typeof list = [];
    for (const a of list) {
      const sch = await this.prisma.workSchedule.findMany({ where: { staffId: a.doctorId, date: a.date } });
      const m = toMinutes(a.slot);
      if (!sch.some((s) => toMinutes(s.startTime) <= m && m < toMinutes(s.endTime))) out.push(a);
    }
    return out;
  }

  // ---------- LT3 Tiếp nhận, LT4 Phân phòng ----------
  /** Gợi ý bác sĩ và phòng đúng chuyên khoa, ít người chờ nhất trong ngày. Lễ tân quyết định. */
  @Get('suggest')
  async suggest(@Query('specialtyId') specialtyId: string) {
    const today = dateOnly(todayStr());
    const schedules = await this.prisma.workSchedule.findMany({
      where: { date: today, staff: { specialtyId: Number(specialtyId), doctorType: 'EXAM', active: true } },
      include: { staff: true, room: true },
    });
    const seen = new Map<string, any>();
    for (const s of schedules) {
      const key = `${s.staffId}-${s.roomId}`;
      if (seen.has(key)) continue;
      const waiting = await this.prisma.visit.count({ where: { date: today, doctorId: s.staffId, status: { in: [VisitStatus.WAITING, VisitStatus.IN_EXAM] } } });
      seen.set(key, { doctorId: s.staffId, doctorName: s.staff.fullName, roomId: s.roomId, roomCode: s.room.code, shift: `${s.startTime}–${s.endTime}`, waiting });
    }
    return [...seen.values()].sort((a, b) => a.waiting - b.waiting);
  }

  private async roomForToday(doctorId: number, slot?: string) {
    const sch = await this.prisma.workSchedule.findMany({ where: { staffId: doctorId, date: dateOnly(todayStr()) }, orderBy: { startTime: 'asc' } });
    if (!sch.length) return null;
    if (slot) {
      const m = toMinutes(slot);
      const hit = sch.find((s) => toMinutes(s.startTime) <= m && m < toMinutes(s.endTime));
      if (hit) return hit.roomId;
    }
    return sch[0].roomId;
  }

  @Post('appointments/:id/check-in')
  async checkIn(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { roomId?: number; emergency?: boolean }) {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException();
    if (appt.status !== ApptStatus.BOOKED) throw new BadRequestException('Lịch hẹn không ở trạng thái đã đặt');
    const date = appt.date.toISOString().slice(0, 10);
    if (date !== todayStr()) throw new BadRequestException('Chỉ tiếp nhận lịch hẹn của hôm nay');
    const roomId = body.roomId ?? (await this.roomForToday(appt.doctorId, appt.slot));
    if (!roomId) throw new BadRequestException('Bác sĩ không có lịch làm việc hôm nay, hãy chọn phòng');
    // Quy tắc 4: đến muộn quá 15 phút thì xếp chung với khách đến trực tiếp.
    const late = Date.now() - slotDateTime(date, appt.slot).getTime() > Rules.LATE_GRACE_MINUTES * 60000;
    const priority = body.emergency ? Priority.EMERGENCY : late ? Priority.WALK_IN : Priority.APPOINTMENT;
    const visit = await this.prisma.$transaction(async (tx) => {
      await tx.appointment.update({ where: { id }, data: { status: ApptStatus.CHECKED_IN } });
      return tx.visit.create({
        data: { date: dateOnly(todayStr()), patientId: appt.patientId, doctorId: appt.doctorId, roomId, appointmentId: id, priority, queueNo: await this.queue.nextQueueNo(roomId) },
        include: { patient: true, room: true, doctor: true },
      });
    });
    await this.audit.log(user, 'CHECK_IN', 'Visit', visit.id, undefined, { patient: `${visit.patient.code} · ${visit.patient.fullName}`, room: visit.room.code, queueNo: visit.queueNo, priority: visit.priority });
    return { ...visit, late };
  }

  /** Khách đến trực tiếp không cần lịch hẹn vẫn có lượt khám. */
  @Post('walk-in')
  async walkIn(@CurrentUser() user: AuthUser, @Body() body: { patientId: number; doctorId: number; roomId?: number; emergency?: boolean }) {
    const patientId = Number(required(body.patientId, 'Chọn hồ sơ bệnh nhân'));
    const doctorId = Number(required(body.doctorId, 'Chọn bác sĩ'));
    const roomId = body.roomId ? Number(body.roomId) : await this.roomForToday(doctorId);
    if (!roomId) throw new BadRequestException('Bác sĩ không có lịch làm việc hôm nay, hãy chọn phòng');
    const open = await this.prisma.visit.findFirst({
      where: { patientId, date: dateOnly(todayStr()), status: { in: [VisitStatus.WAITING, VisitStatus.IN_EXAM] } },
    });
    if (open) throw new BadRequestException('Bệnh nhân đang có lượt chờ khám hôm nay');
    const visit = await this.prisma.visit.create({
      data: { date: dateOnly(todayStr()), patientId, doctorId, roomId, priority: body.emergency ? Priority.EMERGENCY : Priority.WALK_IN, queueNo: await this.queue.nextQueueNo(roomId) },
      include: { patient: true, room: true, doctor: true },
    });
    await this.audit.log(user, 'CHECK_IN', 'Visit', visit.id, undefined, { patient: `${visit.patient.code} · ${visit.patient.fullName}`, room: visit.room.code, queueNo: visit.queueNo, priority: visit.priority });
    return visit;
  }

  @Get('visits')
  visits(@Query('date') date = todayStr()) {
    return this.prisma.visit.findMany({
      where: { date: dateOnly(date) },
      include: { patient: true, room: true, doctor: { select: { fullName: true } } },
      orderBy: [{ status: 'asc' }, { priority: 'asc' }, { queueNo: 'asc' }],
    });
  }

  @Post('visits/:id/room')
  async changeRoom(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { roomId: number; doctorId?: number }) {
    const v = await this.prisma.visit.findUniqueOrThrow({ where: { id } });
    if (v.status !== VisitStatus.WAITING) throw new BadRequestException('Chỉ đổi phòng khi bệnh nhân đang chờ khám');
    const roomId = Number(body.roomId);
    const updated = await this.prisma.visit.update({
      where: { id },
      data: { roomId, doctorId: body.doctorId ? Number(body.doctorId) : v.doctorId, queueNo: await this.queue.nextQueueNo(roomId) },
    });
    await this.audit.log(user, 'CHANGE_ROOM', 'Visit', id, { roomId: v.roomId }, { roomId });
    return updated;
  }

  @Post('visits/:id/cancel')
  async cancelVisit(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const v = await this.prisma.visit.findUniqueOrThrow({ where: { id } });
    if (v.status !== VisitStatus.WAITING) throw new BadRequestException('Chỉ hủy được khi bệnh nhân chưa được khám');
    await this.prisma.visit.update({ where: { id }, data: { status: VisitStatus.CANCELLED } });
    await this.audit.log(user, 'CANCEL', 'Visit', id, { status: v.status }, { status: VisitStatus.CANCELLED });
    return { ok: true };
  }

  // ---------- LT5 Lập hóa đơn, LT6 Thu tiền ----------
  @Get('invoices')
  invoices(@Query('status') status = InvoiceStatus.PENDING, @Query('date') date?: string) {
    return this.prisma.invoice.findMany({
      where: { status, ...(date ? { visit: { date: dateOnly(date) } } : {}) },
      include: invoiceInclude,
      orderBy: { createdAt: status === InvoiceStatus.PENDING ? 'asc' : 'desc' },
      take: 200,
    });
  }

  @Get('invoices/:id')
  invoice(@Param('id', ParseIntPipe) id: number) {
    return this.prisma.invoice.findUniqueOrThrow({ where: { id }, include: invoiceInclude });
  }

  @Post('invoices/:id/purchase')
  purchase(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { itemIds: number[] }) {
    return this.billing.setPurchase(user, id, (body.itemIds ?? []).map(Number));
  }

  @Post('invoices/:id/discount')
  discount(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { discount: number }) {
    return this.billing.setDiscount(user, id, Number(body.discount));
  }

  @Post('invoices/:id/pay-cash')
  pay(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.billing.payCash(user, id);
  }

  @Post('invoices/:id/cancel-lab')
  cancelLab(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.billing.cancelLabInvoice(user, id);
  }
}
