import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AppointmentService } from './appointment.service';
import { dateOnly, posInt, todayStr } from '../common/util';
import { AuthUser, CurrentUser, Public } from '../common/auth';
import { Role } from '../common/constants';

/** Danh mục dùng chung cho mọi vai trò đã đăng nhập: chuyên khoa, bác sĩ, khung giờ trống, bảng giá. */
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appts: AppointmentService,
  ) {}

  /** Trang giới thiệu (không cần đăng nhập): đội ngũ bác sĩ, chuyên khoa và bảng giá dịch vụ. */
  @Public()
  @Get('public')
  async publicInfo() {
    const [doctors, specialties, services] = await Promise.all([
      this.prisma.staff.findMany({
        where: { active: true, doctorType: { not: null }, account: { role: 'DOCTOR', status: 'ACTIVE' } },
        select: { id: true, fullName: true, title: true, doctorType: true, specialty: { select: { name: true, description: true } } },
        orderBy: [{ doctorType: 'asc' }, { id: 'asc' }],
      }),
      this.prisma.specialty.findMany({ select: { id: true, name: true, description: true, isClinical: true }, orderBy: { id: 'asc' } }),
      this.prisma.service.findMany({ where: { active: true }, select: { id: true, name: true, type: true, price: true }, orderBy: [{ type: 'asc' }, { price: 'asc' }] }),
    ]);
    return { doctors, specialties, services };
  }

  @Get('specialties')
  specialties(@Query('clinical') clinical?: string) {
    return this.prisma.specialty.findMany({
      where: clinical === 'true' ? { isClinical: true } : undefined,
      orderBy: { name: 'asc' },
    });
  }

  @Get('doctors')
  doctors(@Query('specialtyId') specialtyId?: string) {
    return this.prisma.staff.findMany({
      where: {
        active: true,
        doctorType: 'EXAM',
        account: { role: 'DOCTOR', status: 'ACTIVE' },
        ...(specialtyId ? { specialtyId: posInt(specialtyId, 'specialtyId') } : {}),
      },
      select: { id: true, fullName: true, title: true, specialtyId: true, specialty: { select: { name: true } } },
      orderBy: { fullName: 'asc' },
    });
  }

  /** Ngày bác sĩ có lịch làm việc trong 30 ngày tới. */
  @Get('doctors/:id/days')
  async doctorDays(@Param('id', ParseIntPipe) id: number) {
    const from = dateOnly(todayStr());
    const to = new Date(from.getTime() + 30 * 86400_000);
    const rows = await this.prisma.workSchedule.findMany({
      where: { staffId: id, date: { gte: from, lte: to } },
      select: { date: true },
      orderBy: { date: 'asc' },
    });
    return [...new Set(rows.map((r) => r.date.toISOString().slice(0, 10)))];
  }

  @Get('doctors/:id/slots')
  slots(@Param('id', ParseIntPipe) id: number, @Query('date') date: string) {
    return this.appts.slots(id, date);
  }

  @Get('services')
  services() {
    return this.prisma.service.findMany({
      where: { active: true },
      include: { specialty: { select: { name: true } }, room: { select: { code: true } } },
      orderBy: [{ type: 'asc' }, { name: 'asc' }],
    });
  }

  @Get('medicines')
  async medicines(@CurrentUser() user: AuthUser) {
    if (user.role === Role.PATIENT) {
      return this.prisma.medicine.findMany({
        where: { active: true },
        select: {
          id: true,
          name: true,
          activeIngredient: true,
          strength: true,
          unit: true,
          doseUnit: true,
          dosesPerUnit: true,
          price: true,
          active: true,
        },
        orderBy: { name: 'asc' },
      });
    }
    const meds = await this.prisma.medicine.findMany({
      where: { active: true },
      include: { lots: { where: { quantity: { gt: 0 }, expiry: { gte: dateOnly(todayStr()) } } } },
      orderBy: { name: 'asc' },
    });
    return meds.map(({ lots, ...m }) => ({
      ...m,
      available: Math.max(0, lots.reduce((s, l) => s + l.quantity, 0) - m.reserved),
    }));
  }

  @Get('rooms')
  rooms() {
    return this.prisma.room.findMany({ include: { specialty: true }, orderBy: { code: 'asc' } });
  }
}
