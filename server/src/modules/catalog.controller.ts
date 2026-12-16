import { Controller, Get, Param, ParseIntPipe, Query } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AppointmentService } from './appointment.service';
import { dateOnly, todayStr } from '../common/util';

/** Danh mục dùng chung cho mọi vai trò đã đăng nhập: chuyên khoa, bác sĩ, khung giờ trống, bảng giá. */
@Controller('catalog')
export class CatalogController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly appts: AppointmentService,
  ) {}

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
        ...(specialtyId ? { specialtyId: Number(specialtyId) } : {}),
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
  async medicines() {
    const meds = await this.prisma.medicine.findMany({
      where: { active: true },
      include: { lots: { where: { quantity: { gt: 0 }, expiry: { gte: dateOnly(todayStr()) } } } },
      orderBy: { name: 'asc' },
    });
    return meds.map(({ lots, ...m }) => ({
      ...m,
      available: lots.reduce((s, l) => s + l.quantity, 0) - m.reserved,
    }));
  }

  @Get('rooms')
  rooms() {
    return this.prisma.room.findMany({ include: { specialty: true }, orderBy: { code: 'asc' } });
  }
}
