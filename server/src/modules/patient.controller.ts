import { BadRequestException, Body, Controller, Get, Param, ParseIntPipe, Post, Put } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { ApptStatus, Role, VisitStatus } from '../common/constants';
import { dateOnly, required, todayStr } from '../common/util';
import { AppointmentService } from './appointment.service';
import { QueueService } from './queue.service';
import { createPatientWithCode } from './auth.controller';
import { encryptText } from '../common/crypto';

export const PATIENT_EDITABLE = ['fullName', 'dob', 'gender', 'nationalId', 'phone', 'address', 'medicalHistory', 'allergies'] as const;

export function patientData(body: Record<string, any>) {
  const data: Record<string, any> = {};
  for (const k of PATIENT_EDITABLE) {
    if (body[k] === undefined) continue;
    if (k === 'fullName') {
      const name = typeof body.fullName === 'string' ? body.fullName.trim() : '';
      if (!name) throw new BadRequestException('Họ tên không được để trống');
      data[k] = name;
    } else {
      data[k] = k === 'dob' ? (body.dob ? dateOnly(body.dob) : null) : k === 'nationalId' ? encryptText(body[k]) : body[k] === '' ? null : body[k];
    }
  }
  return data;
}

/** Lịch sử khám đầy đủ của một hồ sơ (BN6, BS2). */
export function historyQuery(prisma: PrismaService, patientId: number) {
  return prisma.visit.findMany({
    where: { patientId, status: { not: VisitStatus.CANCELLED } },
    orderBy: { arrivedAt: 'desc' },
    include: {
      doctor: { select: { fullName: true, specialty: { select: { name: true } } } },
      room: { select: { code: true } },
      record: true,
      labOrders: { include: { service: true }, where: { status: { not: 'CANCELLED' } } },
      prescription: { include: { items: { include: { medicine: true } } } },
      invoices: { include: { items: true }, where: { status: { not: 'CANCELLED' } } },
    },
  });
}

@Roles(Role.PATIENT)
@Controller('me')
export class PatientController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appts: AppointmentService,
    private readonly queue: QueueService,
    private readonly audit: AuditService,
  ) {}

  /** BN2: hồ sơ của chính mình và người thân. */
  @Get('profiles')
  profiles(@CurrentUser() user: AuthUser) {
    return this.prisma.patient.findMany({ where: { accountId: user.accountId }, orderBy: { id: 'asc' } });
  }

  @Post('profiles')
  async addRelative(@CurrentUser() user: AuthUser, @Body() body: any) {
    const fullName = required(body.fullName, 'Nhập họ tên').trim();
    const relation = required(body.relation, 'Nhập quan hệ (ví dụ: Con, Mẹ)').trim();
    return createPatientWithCode(this.prisma, (code) =>
      this.prisma.patient.create({
        data: {
          ...patientData(body),
          fullName,
          relation,
          code,
          accountId: user.accountId,
        },
      }),
    );
  }

  @Put('profiles/:id')
  async updateProfile(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.appts.assertOwnsPatient(user, id);
    const updated = await this.prisma.patient.update({ where: { id }, data: patientData(body) });
    await this.audit.log(user, 'UPDATE', 'Patient', id, before, updated);
    return updated;
  }

  @Get('appointments')
  async appointments(@CurrentUser() user: AuthUser) {
    await this.appts.markNoShows();
    return this.prisma.appointment.findMany({
      where: { patient: { accountId: user.accountId } },
      orderBy: [{ date: 'desc' }, { slot: 'desc' }],
      include: { patient: true, doctor: { include: { specialty: true } } },
      take: 100,
    });
  }

  @Post('appointments')
  book(@CurrentUser() user: AuthUser, @Body() body: any) {
    return this.appts.book(user, {
      patientId: Number(body.patientId),
      doctorId: Number(body.doctorId),
      date: body.date,
      slot: body.slot,
      reason: body.reason,
    });
  }

  @Post('appointments/:id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.appts.cancel(user, id, body.reason);
  }

  /** BN5: trạng thái hôm nay - lịch, phòng, số thứ tự, số người chờ trước. */
  @Get('status')
  async status(@CurrentUser() user: AuthUser) {
    const today = dateOnly(todayStr());
    const [appointments, visits] = await Promise.all([
      this.prisma.appointment.findMany({
        where: { patient: { accountId: user.accountId }, date: { gte: today }, status: ApptStatus.BOOKED },
        include: { patient: true, doctor: { include: { specialty: true } } },
        orderBy: [{ date: 'asc' }, { slot: 'asc' }],
      }),
      this.prisma.visit.findMany({
        where: { patient: { accountId: user.accountId }, date: today },
        include: {
          patient: true,
          room: true,
          doctor: { select: { fullName: true } },
          labOrders: { include: { service: true, room: true }, where: { status: { not: 'CANCELLED' } } },
        },
        orderBy: { arrivedAt: 'desc' },
      }),
    ]);
    const withAhead = await Promise.all(visits.map(async (v) => { const a = await this.queue.aheadInfo(v.id); return { ...v, peopleAhead: a.ahead, priorityAhead: a.priorityAhead }; }));
    return { appointments, visits: withAhead };
  }

  /** BN6: lịch sử khám của một hồ sơ do mình quản lý. */
  @Get('profiles/:id/history')
  async history(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.appts.assertOwnsPatient(user, id);
    const p = await this.prisma.patient.findUnique({ where: { id }, select: { code: true, fullName: true } });
    await this.audit.log(user, 'VIEW', 'MedicalHistory', id, undefined, { patient: `${p?.code} · ${p?.fullName}` });
    const visits = await historyQuery(this.prisma, id);
    // Bệnh nhân chỉ xem lượt đã hoàn tất hoặc đang chờ phát thuốc (đã có kết luận).
    return visits.filter((v) => v.status === VisitStatus.COMPLETED || v.status === VisitStatus.AWAITING_DISPENSE);
  }
}
