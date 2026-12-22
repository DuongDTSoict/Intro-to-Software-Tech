import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { ApptStatus, InvoiceStatus, Priority, Role, Rules, VisitStatus } from '../common/constants';
import { lockRow } from '../common/db-locks';
import { dateOnly, dateToStr, localDayEndExclusive, localDayStart, nonNegInt, optStr, posInt, reqArr, reqStr, slotDateTime, todayStr, toMinutes, VN_OFFSET_MS } from '../common/util';
import { AppointmentService } from './appointment.service';
import { QueueService } from './queue.service';
import { BillingService, invoiceInclude } from './billing.service';
import { patientData } from './patient.controller';
import { createPatientWithCode } from './auth.controller';

function shiftCoversSlot(startTime: string, endTime: string, slot: string): boolean {
  const m = toMinutes(slot);
  return toMinutes(startTime) <= m && m + Rules.SLOT_MINUTES <= toMinutes(endTime);
}

/** Thứ tự hiện lượt khám cho lễ tân: theo luồng khám, người đang chờ lên đầu (xếp theo tên trạng thái thì "Hoàn tất" đứng gần đầu). */
const VISIT_ORDER: string[] = Object.values(VisitStatus);

/** Giờ hiện tại HH:MM theo giờ Việt Nam. */
const nowHhMm = () => new Date(Date.now() + VN_OFFSET_MS).toISOString().slice(11, 16);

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
    const s = typeof q === 'string' ? q.trim() : '';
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
    const fullName = reqStr(body?.fullName, 'Nhập họ tên', 200);
    const p = await createPatientWithCode(this.prisma, (code) =>
      this.prisma.patient.create({ data: { ...patientData(body), fullName, code } }),
    );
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
    const docId = doctorId ? posInt(doctorId, 'doctorId') : undefined;
    return this.prisma.appointment.findMany({
      where: { date: dateOnly(date), ...(docId ? { doctorId: docId } : {}) },
      include: { patient: true, doctor: { include: { specialty: true } }, visits: { select: { id: true, status: true, queueNo: true } } },
      orderBy: [{ slot: 'asc' }],
    });
  }

  @Post('appointments')
  book(@CurrentUser() user: AuthUser, @Body() body: any) {
    return this.appts.book(user, {
      patientId: posInt(body?.patientId, 'Hồ sơ bệnh nhân'),
      doctorId: posInt(body?.doctorId, 'Bác sĩ'),
      date: body?.date,
      slot: body?.slot,
      reason: optStr(body?.reason, 500) ?? undefined,
    });
  }

  @Post('appointments/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.appts.cancel(user, id, body?.reason);
  }

  @Post('appointments/:id/reschedule')
  reschedule(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.appts.reschedule(user, id, {
      doctorId: posInt(body?.doctorId, 'Bác sĩ'),
      date: body?.date,
      slot: body?.slot,
    });
  }

  /** Quy tắc 6: lịch bị ảnh hưởng khi bác sĩ không còn ca (hoặc bác sĩ/phòng ngừng hoạt động). Batch query (không N+1). */
  @Get('appointments-affected')
  async affected() {
    const list = await this.prisma.appointment.findMany({
      where: { status: ApptStatus.BOOKED, date: { gte: dateOnly(todayStr()) } },
      include: {
        patient: true,
        doctor: { include: { specialty: true, account: { select: { status: true } } } },
      },
      orderBy: [{ date: 'asc' }, { slot: 'asc' }],
    });
    if (!list.length) return [];

    const doctorIds = [...new Set(list.map((a) => a.doctorId))];
    const minDate = list[0].date;
    const maxDate = list[list.length - 1].date;
    const schedules = await this.prisma.workSchedule.findMany({
      where: { staffId: { in: doctorIds }, date: { gte: minDate, lte: maxDate } },
      include: { room: { select: { status: true } } },
    });
    const byKey = new Map<string, typeof schedules>();
    for (const s of schedules) {
      const k = `${s.staffId}|${dateToStr(s.date)}`;
      const arr = byKey.get(k) ?? [];
      arr.push(s);
      byKey.set(k, arr);
    }

    return list.filter((a) => {
      if (!a.doctor.active || a.doctor.account.status !== 'ACTIVE' || a.doctor.doctorType !== 'EXAM') return true;
      const sch = byKey.get(`${a.doctorId}|${dateToStr(a.date)}`) ?? [];
      return !sch.some((s) => s.room.status === 'ACTIVE' && shiftCoversSlot(s.startTime, s.endTime, a.slot));
    });
  }

  // ---------- LT3 Tiếp nhận, LT4 Phân phòng ----------
  /** Gợi ý bác sĩ và phòng đúng chuyên khoa, ít người chờ nhất trong ngày. Lễ tân quyết định. */
  @Get('suggest')
  async suggest(@Query('specialtyId') specialtyId: string) {
    const specId = posInt(specialtyId, 'specialtyId');
    const today = dateOnly(todayStr());
    const schedules = await this.prisma.workSchedule.findMany({
      where: {
        date: today,
        room: { type: 'EXAM', status: 'ACTIVE' },
        staff: { specialtyId: specId, doctorType: 'EXAM', active: true, account: { status: 'ACTIVE' } },
      },
      include: { staff: true, room: true },
      orderBy: { startTime: 'asc' },
    });
    const now = nowHhMm();
    const seen = new Map<string, any>();
    for (const s of schedules) {
      const key = `${s.staffId}-${s.roomId}`;
      // Cùng bác sĩ, cùng phòng có hai ca: hiện ca chưa kết thúc.
      if (seen.has(key) && !seen.get(key).ended) continue;
      const waiting = await this.prisma.visit.count({ where: { date: today, doctorId: s.staffId, status: { in: [VisitStatus.WAITING, VisitStatus.IN_EXAM] } } });
      seen.set(key, { doctorId: s.staffId, doctorName: s.staff.fullName, roomId: s.roomId, roomCode: s.room.code, shift: `${s.startTime}–${s.endTime}`, ended: s.endTime <= now, waiting });
    }
    // Ca đã hết xếp cuối: phòng trống vì bác sĩ đã về không được thành gợi ý đầu tiên.
    return [...seen.values()].sort((a, b) => Number(a.ended) - Number(b.ended) || a.waiting - b.waiting);
  }

  private async roomForToday(doctorId: number, slot?: string) {
    const sch = await this.prisma.workSchedule.findMany({
      where: { staffId: doctorId, date: dateOnly(todayStr()), room: { type: 'EXAM', status: 'ACTIVE' } },
      orderBy: { startTime: 'asc' },
    });
    if (!sch.length) return null;
    if (slot) {
      const hit = sch.find((s) => shiftCoversSlot(s.startTime, s.endTime, slot));
      if (hit) return hit.roomId;
    }
    // Khách trực tiếp: ca đang diễn ra hoặc sắp tới gần nhất; hết ca thì lấy ca cuối ngày.
    const now = nowHhMm();
    return (sch.find((s) => s.endTime > now) ?? sch[sch.length - 1]).roomId;
  }

  private async assertExamDoctor(doctorId: number) {
    const doc = await this.prisma.staff.findUnique({ where: { id: doctorId }, include: { account: { select: { status: true } } } });
    if (!doc || !doc.active || doc.doctorType !== 'EXAM' || doc.account.status !== 'ACTIVE') {
      throw new BadRequestException('Bác sĩ khám không hợp lệ hoặc đã ngừng hoạt động');
    }
    return doc;
  }

  private async assertExamRoom(roomId: number) {
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room || room.type !== 'EXAM' || room.status !== 'ACTIVE') {
      throw new BadRequestException('Phòng khám không hợp lệ hoặc đã ngừng hoạt động');
    }
    return room;
  }

  @Post('appointments/:id/check-in')
  async checkIn(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { roomId?: number; emergency?: boolean }) {
    const appt = await this.prisma.appointment.findUnique({ where: { id } });
    if (!appt) throw new NotFoundException('Không tìm thấy lịch hẹn');
    if (appt.status !== ApptStatus.BOOKED) throw new BadRequestException('Lịch hẹn không ở trạng thái đã đặt');
    const date = appt.date.toISOString().slice(0, 10);
    if (date !== todayStr()) throw new BadRequestException('Chỉ tiếp nhận lịch hẹn của hôm nay');
    await this.assertExamDoctor(appt.doctorId);
    const roomId = body?.roomId ? posInt(body.roomId, 'roomId') : await this.roomForToday(appt.doctorId, appt.slot);
    if (!roomId) throw new BadRequestException('Bác sĩ không có lịch làm việc hôm nay, hãy chọn phòng');
    await this.assertExamRoom(roomId);
    // Quy tắc 4: đến muộn quá 15 phút thì xếp chung với khách đến trực tiếp.
    const late = Date.now() - slotDateTime(date, appt.slot).getTime() > Rules.LATE_GRACE_MINUTES * 60000;
    const priority = body?.emergency ? Priority.EMERGENCY : late ? Priority.WALK_IN : Priority.APPOINTMENT;
    try {
      const visit = await this.prisma.$transaction(async (tx) => {
        await lockRow(tx, 'Room', roomId);
        await lockRow(tx, 'Appointment', id);
        const claimed = await tx.appointment.updateMany({ where: { id, status: ApptStatus.BOOKED }, data: { status: ApptStatus.CHECKED_IN } });
        if (claimed.count === 0) throw new BadRequestException('Lịch hẹn này đã được tiếp nhận hoặc hủy');
        const open = await tx.visit.findFirst({
          where: {
            patientId: appt.patientId,
            doctorId: appt.doctorId,
            date: dateOnly(todayStr()),
            status: { in: [VisitStatus.WAITING, VisitStatus.IN_EXAM, VisitStatus.AWAITING_LAB_PAYMENT, VisitStatus.AWAITING_RESULTS] },
          },
        });
        if (open) throw new BadRequestException(`Bệnh nhân đang có lượt khám số ${open.queueNo} với bác sĩ này chưa hoàn tất`);
        return tx.visit.create({
          data: {
            date: dateOnly(todayStr()),
            patientId: appt.patientId,
            doctorId: appt.doctorId,
            roomId,
            appointmentId: id,
            priority,
            queueNo: await this.queue.nextQueueNo(roomId, todayStr(), tx),
          },
          include: { patient: true, room: true, doctor: true },
        });
      });
      await this.audit.log(user, 'CHECK_IN', 'Visit', visit.id, undefined, { patient: `${visit.patient.code} · ${visit.patient.fullName}`, room: visit.room.code, queueNo: visit.queueNo, priority: visit.priority });
      return { ...visit, late };
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        throw new BadRequestException('Lịch hẹn này đã được tiếp nhận');
      }
      throw e;
    }
  }

  /** Khách đến trực tiếp không cần lịch hẹn vẫn có lượt khám. */
  @Post('walk-in')
  async walkIn(@CurrentUser() user: AuthUser, @Body() body: { patientId: number; doctorId: number; roomId?: number; emergency?: boolean }) {
    const patientId = posInt(body?.patientId, 'Hồ sơ bệnh nhân');
    const doctorId = posInt(body?.doctorId, 'Bác sĩ');
    await this.assertExamDoctor(doctorId);
    const roomId = body?.roomId ? posInt(body.roomId, 'roomId') : await this.roomForToday(doctorId);
    if (!roomId) throw new BadRequestException('Bác sĩ không có lịch làm việc hôm nay, hãy chọn phòng');
    await this.assertExamRoom(roomId);
    const patient = await this.prisma.patient.findUnique({ where: { id: patientId } });
    if (!patient) throw new NotFoundException('Không tìm thấy hồ sơ bệnh nhân');
    const visit = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Room', roomId);
      await lockRow(tx, 'Patient', patientId);
      const open = await tx.visit.findFirst({
        where: {
          patientId,
          date: dateOnly(todayStr()),
          status: { in: [VisitStatus.WAITING, VisitStatus.IN_EXAM, VisitStatus.AWAITING_LAB_PAYMENT, VisitStatus.AWAITING_RESULTS] },
        },
      });
      if (open) throw new BadRequestException('Bệnh nhân đang có lượt khám chưa hoàn tất hôm nay');
      // Tạo lượt vãng lai sẽ bỏ treo lịch hẹn (thành "không đến") và mất mức ưu tiên của khách đặt trước.
      const booked = await tx.appointment.findFirst({ where: { patientId, doctorId, date: dateOnly(todayStr()), status: ApptStatus.BOOKED }, orderBy: { slot: 'asc' } });
      if (booked) throw new BadRequestException(`Bệnh nhân có lịch hẹn lúc ${booked.slot} hôm nay với bác sĩ này, hãy tiếp nhận từ danh sách lịch hẹn`);
      return tx.visit.create({
        data: {
          date: dateOnly(todayStr()),
          patientId,
          doctorId,
          roomId,
          priority: body?.emergency ? Priority.EMERGENCY : Priority.WALK_IN,
          queueNo: await this.queue.nextQueueNo(roomId, todayStr(), tx),
        },
        include: { patient: true, room: true, doctor: true },
      });
    });
    await this.audit.log(user, 'CHECK_IN', 'Visit', visit.id, undefined, { patient: `${visit.patient.code} · ${visit.patient.fullName}`, room: visit.room.code, queueNo: visit.queueNo, priority: visit.priority });
    return visit;
  }

  @Get('visits')
  async visits(@Query('date') date = todayStr()) {
    const list = await this.prisma.visit.findMany({
      where: { date: dateOnly(date) },
      include: { patient: true, room: true, doctor: { select: { fullName: true } } },
      orderBy: [{ priority: 'asc' }, { queueNo: 'asc' }],
    });
    return list.sort((a, b) => VISIT_ORDER.indexOf(a.status) - VISIT_ORDER.indexOf(b.status));
  }

  @Post('visits/:id/room')
  async changeRoom(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { roomId: number; doctorId?: number }) {
    const roomId = posInt(body?.roomId, 'roomId');
    await this.assertExamRoom(roomId);
    const reqDoctorId = body?.doctorId ? posInt(body.doctorId, 'doctorId') : undefined;
    if (reqDoctorId) await this.assertExamDoctor(reqDoctorId);

    const { before, updated } = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Room', roomId);
      await lockRow(tx, 'Visit', id);
      const v = await tx.visit.findUnique({ where: { id } });
      if (!v) throw new NotFoundException('Không tìm thấy lượt khám');
      if (v.status !== VisitStatus.WAITING) throw new BadRequestException('Chỉ đổi phòng khi bệnh nhân đang chờ khám');
      const doctorId = reqDoctorId ?? v.doctorId;
      const visitDate = dateToStr(v.date);
      const next = await tx.visit.update({
        where: { id },
        // Chỉ đổi bác sĩ trong cùng phòng thì giữ số cũ, không đẩy bệnh nhân xuống cuối hàng.
        data: { roomId, doctorId, queueNo: v.roomId === roomId ? v.queueNo : await this.queue.nextQueueNo(roomId, visitDate, tx) },
      });
      return { before: v, updated: next };
    });
    await this.audit.log(user, 'CHANGE_ROOM', 'Visit', id, { roomId: before.roomId, doctorId: before.doctorId }, { roomId, doctorId: updated.doctorId });
    return updated;
  }

  @Post('visits/:id/cancel')
  async cancelVisit(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const { status, appointmentId } = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', id);
      const v = await tx.visit.findUnique({
        where: { id },
        include: { record: { select: { id: true } }, labOrders: { select: { id: true }, take: 1 }, invoices: { select: { id: true }, take: 1 } },
      });
      if (!v) throw new NotFoundException('Không tìm thấy lượt khám');
      if (v.status !== VisitStatus.WAITING || v.startedAt !== null || v.record || v.labOrders.length || v.invoices.length) {
        throw new BadRequestException('Chỉ hủy được khi bệnh nhân chưa được khám và chưa phát sinh bệnh án/chỉ định/hóa đơn');
      }
      await tx.visit.update({ where: { id }, data: { status: VisitStatus.CANCELLED, appointmentId: null } });
      if (v.appointmentId) {
        await tx.appointment.updateMany({
          where: { id: v.appointmentId, status: ApptStatus.CHECKED_IN },
          data: { status: ApptStatus.BOOKED },
        });
      }
      return { status: v.status, appointmentId: v.appointmentId };
    });
    await this.audit.log(user, 'CANCEL', 'Visit', id, { status }, { status: VisitStatus.CANCELLED, appointmentId });
    return { ok: true };
  }

  // ---------- LT5 Lập hóa đơn, LT6 Thu tiền ----------
  @Get('invoices')
  invoices(@Query('status') status: string = InvoiceStatus.PENDING, @Query('date') date?: string) {
    // "Đã thu hôm nay" tính theo ngày THU TIỀN (khớp báo cáo quản trị), không theo ngày khám.
    const byDate = !date
      ? {}
      : status === InvoiceStatus.PAID
        ? { paidAt: { gte: localDayStart(date), lt: localDayEndExclusive(date) } }
        : { visit: { date: dateOnly(date) } };
    return this.prisma.invoice.findMany({
      where: { status, ...byDate },
      include: invoiceInclude,
      orderBy: { createdAt: status === InvoiceStatus.PENDING ? 'asc' : 'desc' },
      take: date ? 2000 : 200, // lọc theo ngày: phải đủ dòng để cộng tổng thu
    });
  }

  @Get('invoices/:id')
  invoice(@Param('id', ParseIntPipe) id: number) {
    return this.prisma.invoice.findUniqueOrThrow({ where: { id }, include: invoiceInclude });
  }

  @Post('invoices/:id/purchase')
  purchase(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { itemIds: number[] }) {
    const ids = reqArr(body?.itemIds, 'Danh sách thuốc không hợp lệ').map((x) => posInt(x, 'Mã dòng thuốc'));
    return this.billing.setPurchase(user, id, ids);
  }

  @Post('invoices/:id/discount')
  discount(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { discount: number }) {
    return this.billing.setDiscount(user, id, nonNegInt(body?.discount, 'Giảm giá'));
  }

  @Post('invoices/:id/pay-cash')
  pay(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body?: { expectedAmount?: number }) {
    const expected = body?.expectedAmount == null ? undefined : nonNegInt(body.expectedAmount, 'Số tiền thu');
    return this.billing.payCash(user, id, expected);
  }

  @Post('invoices/:id/cancel-lab')
  cancelLab(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.billing.cancelLabInvoice(user, id);
  }
}
