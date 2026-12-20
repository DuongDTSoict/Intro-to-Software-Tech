import { BadRequestException, Body, Controller, Delete, Get, Param, ParseIntPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { InvoiceStatus, Role, VisitStatus } from '../common/constants';
import { dateOnly, dateToStr, localDayEndExclusive, localDayStart, nonNegInt, required, todayStr, toMinutes } from '../common/util';
import { BillingService, invoiceInclude } from './billing.service';

const STAFF_ROLES: string[] = [Role.RECEPTIONIST, Role.DOCTOR, Role.PHARMACIST, Role.ADMIN];

@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
  ) {}

  // ---------- QT1 Quản lý nhân sự ----------
  @Get('staff')
  staff() {
    return this.prisma.staff.findMany({
      include: { account: { select: { email: true, phone: true, role: true, status: true } }, specialty: true },
      orderBy: { id: 'asc' },
    });
  }

  @Post('staff')
  async createStaff(@CurrentUser() user: AuthUser, @Body() body: any) {
    const role = required(body.role, 'Chọn vai trò');
    if (!STAFF_ROLES.includes(role)) throw new BadRequestException('Vai trò không hợp lệ');
    const email = required(body.email, 'Nhập email').trim().toLowerCase();
    if (await this.prisma.account.findUnique({ where: { email } })) throw new BadRequestException('Email đã tồn tại');
    if ((body.password ?? '').length < 6) throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    const s = await this.prisma.staff.create({
      data: {
        fullName: required(body.fullName, 'Nhập họ tên'),
        title: body.title || null,
        licenseNo: body.licenseNo || null,
        doctorType: role === Role.DOCTOR ? body.doctorType || 'EXAM' : null,
        specialty: body.specialtyId ? { connect: { id: Number(body.specialtyId) } } : undefined,
        account: { create: { email, phone: body.phone || null, role, passwordHash: await bcrypt.hash(body.password, 10) } },
      },
    });
    await this.audit.log(user, 'CREATE', 'Staff', s.id, undefined, { ...body, password: undefined });
    return s;
  }

  @Put('staff/:id')
  async updateStaff(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.staff.findUniqueOrThrow({ where: { id }, include: { account: true } });
    const role = body.role ?? before.account.role;
    if (!STAFF_ROLES.includes(role)) throw new BadRequestException('Vai trò không hợp lệ');
    if (before.accountId === user.accountId && role !== Role.ADMIN) {
      throw new BadRequestException('Không thể tự hạ quyền quản trị của chính mình');
    }
    if (body.password && String(body.password).length < 6) {
      throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    }
    const s = await this.prisma.staff.update({
      where: { id },
      data: {
        fullName: body.fullName ?? before.fullName,
        title: body.title ?? before.title,
        licenseNo: body.licenseNo ?? before.licenseNo,
        doctorType: role === Role.DOCTOR ? body.doctorType ?? before.doctorType ?? 'EXAM' : null,
        specialty: body.specialtyId === undefined ? undefined : body.specialtyId ? { connect: { id: Number(body.specialtyId) } } : { disconnect: true },
        account: {
          update: {
            role,
            phone: body.phone ?? before.account.phone,
            ...(body.password ? { passwordHash: await bcrypt.hash(body.password, 10) } : {}),
          },
        },
      },
    });
    await this.audit.log(user, 'UPDATE', 'Staff', id, { ...before, account: { role: before.account.role } }, { ...body, password: body.password ? '***' : undefined });
    return s;
  }

  /** Nhân sự đã phát sinh giao dịch chỉ được khóa, không xóa. */
  @Post('staff/:id/lock')
  async lock(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { locked: boolean }) {
    const s = await this.prisma.staff.findUniqueOrThrow({ where: { id } });
    if (s.accountId === user.accountId) throw new BadRequestException('Không thể tự khóa tài khoản của mình');
    await this.prisma.staff.update({
      where: { id },
      data: { active: !body.locked, account: { update: { status: body.locked ? 'LOCKED' : 'ACTIVE', failedLogins: 0, lockedUntil: null } } },
    });
    await this.audit.log(user, body.locked ? 'LOCK' : 'UNLOCK', 'Staff', id, { active: s.active }, { active: !body.locked, staff: s.fullName });
    return { ok: true };
  }

  // ---------- Chuyên khoa, phòng ----------
  @Post('specialties')
  createSpecialty(@Body() body: any) {
    return this.prisma.specialty.create({ data: { name: required(body.name, 'Nhập tên'), description: body.description || null, isClinical: body.isClinical !== false } });
  }

  @Put('specialties/:id')
  updateSpecialty(@Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.prisma.specialty.update({ where: { id }, data: { name: body.name, description: body.description, isClinical: body.isClinical } });
  }

  @Post('rooms')
  createRoom(@Body() body: any) {
    return this.prisma.room.create({ data: { code: required(body.code, 'Nhập số phòng'), type: body.type === 'LAB' ? 'LAB' : 'EXAM', specialtyId: Number(required(body.specialtyId, 'Chọn chuyên khoa')) } });
  }

  @Put('rooms/:id')
  updateRoom(@Param('id', ParseIntPipe) id: number, @Body() body: any) {
    return this.prisma.room.update({
      where: { id },
      data: { code: body.code, type: body.type, status: body.status, specialtyId: body.specialtyId ? Number(body.specialtyId) : undefined },
    });
  }

  // ---------- QT2 Lịch làm việc ----------
  @Get('schedules')
  schedules(@Query('from') from = todayStr(), @Query('to') to?: string) {
    const start = dateOnly(from);
    const end = to ? dateOnly(to) : new Date(start.getTime() + 6 * 86400_000);
    return this.prisma.workSchedule.findMany({
      where: { date: { gte: start, lte: end } },
      include: { staff: { select: { fullName: true, doctorType: true, specialty: { select: { name: true } } } }, room: true },
      orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    });
  }

  /** Xếp ca cho nhiều ngày một lần: từ ngày - đến ngày, chọn thứ trong tuần. */
  @Post('schedules')
  async createSchedules(@CurrentUser() user: AuthUser, @Body() body: any) {
    const staffId = Number(required(body.staffId, 'Chọn nhân viên'));
    const roomId = Number(required(body.roomId, 'Chọn phòng'));
    const { startTime, endTime } = body;
    if (!/^\d{2}:\d{2}$/.test(startTime ?? '') || !/^\d{2}:\d{2}$/.test(endTime ?? '') || toMinutes(startTime) >= toMinutes(endTime)) {
      throw new BadRequestException('Giờ bắt đầu, kết thúc không hợp lệ');
    }
    const from = dateOnly(body.from);
    const to = dateOnly(body.to ?? body.from);
    if (from > to) {
      throw new BadRequestException('Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc');
    }
    const daysCount = Math.round((to.getTime() - from.getTime()) / 86400_000) + 1;
    if (daysCount > 90) {
      throw new BadRequestException('Chỉ được xếp lịch tối đa 90 ngày mỗi lần');
    }
    if (Array.isArray(body.weekdays) && body.weekdays.length === 0) {
      throw new BadRequestException('Chọn ít nhất một thứ trong tuần');
    }
    const weekdays: number[] = body.weekdays == null ? [0, 1, 2, 3, 4, 5, 6] : body.weekdays.map(Number);
    const created: unknown[] = [];
    const conflicts: string[] = [];
    for (let d = from; d <= to; d = new Date(d.getTime() + 86400_000)) {
      if (!weekdays.includes(d.getUTCDay())) continue;
      const overlapping = await this.prisma.workSchedule.findMany({ where: { date: d, OR: [{ staffId }, { roomId }] } });
      const clash = overlapping.find((s) => toMinutes(s.startTime) < toMinutes(endTime) && toMinutes(startTime) < toMinutes(s.endTime));
      if (clash) {
        conflicts.push(dateToStr(d));
        continue;
      }
      created.push(await this.prisma.workSchedule.create({ data: { staffId, roomId, date: d, startTime, endTime } }));
    }
    await this.audit.log(user, 'CREATE', 'WorkSchedule', staffId, undefined, { count: created.length, conflicts });
    return { created: created.length, conflicts };
  }

  @Delete('schedules/:id')
  async deleteSchedule(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const s = await this.prisma.workSchedule.delete({ where: { id } });
    await this.audit.log(user, 'DELETE', 'WorkSchedule', id, s);
    return { ok: true };
  }

  // ---------- QT3 Thuốc, vật tư ----------
  @Get('medicines')
  medicines() {
    return this.prisma.medicine.findMany({ orderBy: { name: 'asc' } });
  }

  @Post('medicines')
  createMedicine(@Body() body: any) {
    return this.prisma.medicine.create({
      data: {
        name: required(body.name, 'Nhập tên thuốc'),
        activeIngredient: required(body.activeIngredient, 'Nhập hoạt chất'),
        strength: body.strength || null,
        unit: required(body.unit, 'Nhập đơn vị'),
        ...doseFields(body),
        price: nonNegInt(body.price ?? 0, 'Giá bán'),
        minStock: nonNegInt(body.minStock ?? 0, 'Tồn tối thiểu'),
      },
    });
  }

  @Put('medicines/:id')
  async updateMedicine(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.medicine.findUniqueOrThrow({ where: { id } });
    const m = await this.prisma.medicine.update({
      where: { id },
      data: {
        name: body.name,
        activeIngredient: body.activeIngredient,
        strength: body.strength,
        unit: body.unit,
        ...doseFields(body, before),
        price: body.price === undefined ? undefined : nonNegInt(body.price, 'Giá bán'),
        minStock: body.minStock === undefined ? undefined : nonNegInt(body.minStock, 'Tồn tối thiểu'),
        active: body.active,
      },
    });
    await this.audit.log(user, 'UPDATE', 'Medicine', id, before, m);
    return m;
  }

  // ---------- QT4 Dịch vụ và giá (lưu lịch sử giá) ----------
  @Get('services')
  services() {
    return this.prisma.service.findMany({ include: { specialty: true, room: true }, orderBy: [{ type: 'asc' }, { name: 'asc' }] });
  }

  @Post('services')
  createService(@Body() body: any) {
    const price = nonNegInt(body.price ?? 0, 'Giá dịch vụ');
    return this.prisma.service.create({
      data: {
        name: required(body.name, 'Nhập tên dịch vụ'),
        type: ['EXAM', 'LAB', 'IMAGING'].includes(body.type) ? body.type : 'EXAM',
        price,
        specialtyId: body.specialtyId ? Number(body.specialtyId) : null,
        roomId: body.roomId ? Number(body.roomId) : null,
        priceHistory: JSON.stringify([{ price, from: new Date() }]),
      },
    });
  }

  @Put('services/:id')
  async updateService(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.service.findUniqueOrThrow({ where: { id } });
    const history = JSON.parse(before.priceHistory ?? '[]');
    const price = body.price === undefined ? before.price : nonNegInt(body.price, 'Giá dịch vụ');
    if (price !== before.price) history.push({ price, from: new Date() });
    const s = await this.prisma.service.update({
      where: { id },
      data: {
        name: body.name,
        type: body.type,
        price,
        active: body.active,
        specialtyId: body.specialtyId === undefined ? undefined : body.specialtyId ? Number(body.specialtyId) : null,
        roomId: body.roomId === undefined ? undefined : body.roomId ? Number(body.roomId) : null,
        priceHistory: JSON.stringify(history),
      },
    });
    await this.audit.log(user, 'UPDATE', 'Service', id, before, s);
    return s;
  }

  // ---------- QT5 Báo cáo thống kê ----------
  @Get('stats')
  async stats(@Query('from') from?: string, @Query('to') to?: string) {
    const end = dateOnly(to ?? todayStr());
    const start = from ? dateOnly(from) : new Date(end.getTime() - 29 * 86400_000);
    if (start > end) {
      throw new BadRequestException('Từ ngày phải nhỏ hơn hoặc bằng đến ngày');
    }
    const daysCount = Math.round((end.getTime() - start.getTime()) / 86400_000) + 1;
    if (daysCount > 366) {
      throw new BadRequestException('Khoảng thống kê tối đa 366 ngày');
    }
    const fromStr = dateToStr(start);
    const toStr = dateToStr(end);

    const [invoices, visits, patients, doctors] = await Promise.all([
      this.prisma.invoice.findMany({
        // Lọc paidAt theo giờ cục bộ của máy chủ để khớp 100% với gom nhóm todayStr(inv.paidAt!).
        where: { status: InvoiceStatus.PAID, paidAt: { gte: localDayStart(fromStr), lt: localDayEndExclusive(toStr) } },
        include: { items: true, visit: { select: { doctor: { select: { fullName: true } } } } },
      }),
      this.prisma.visit.findMany({ where: { date: { gte: start, lte: end }, status: { not: VisitStatus.CANCELLED } }, select: { date: true, patientId: true } }),
      this.prisma.patient.count(),
      this.prisma.staff.count({ where: { account: { role: Role.DOCTOR }, active: true } }),
    ]);

    const byDay = new Map<string, { date: string; revenue: number; visits: number }>();
    for (let d = start; d <= end; d = new Date(d.getTime() + 86400_000)) byDay.set(dateToStr(d), { date: dateToStr(d), revenue: 0, visits: 0 });
    const byDoctor = new Map<string, number>();
    const byService = new Map<string, { name: string; kind: string; quantity: number; revenue: number }>();
    let revenue = 0;
    for (const inv of invoices) {
      const net = inv.total - inv.discount;
      revenue += net;
      const key = todayStr(inv.paidAt!);
      const row = byDay.get(key);
      if (row) row.revenue += net;
      const doc = inv.visit.doctor.fullName;
      byDoctor.set(doc, (byDoctor.get(doc) ?? 0) + net);
      for (const it of inv.items) {
        const k = `${it.kind}|${it.name}`;
        const s = byService.get(k) ?? { name: it.name, kind: it.kind, quantity: 0, revenue: 0 };
        s.quantity += it.quantity;
        s.revenue += it.quantity * it.unitPrice;
        byService.set(k, s);
      }
    }
    for (const v of visits) {
      const row = byDay.get(dateToStr(v.date));
      if (row) row.visits += 1;
    }
    return {
      range: { from: dateToStr(start), to: dateToStr(end) },
      totals: { revenue, visits: visits.length, uniquePatients: new Set(visits.map((v) => v.patientId)).size, patients, doctors },
      byDay: [...byDay.values()],
      byDoctor: [...byDoctor.entries()].map(([name, revenue]) => ({ name, revenue })).sort((a, b) => b.revenue - a.revenue),
      byService: [...byService.values()].sort((a, b) => b.revenue - a.revenue),
    };
  }

  /** QT5: xuất báo cáo ra tệp Excel (.xlsx): tổng quan, theo ngày, theo bác sĩ, theo dịch vụ. */
  @Get('reports/export')
  async exportReport(@Res() res: Response, @Query('from') from?: string, @Query('to') to?: string) {
    const st = await this.stats(from, to);
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Phòng khám Tai Mũi Họng Việt Tâm';
    wb.created = new Date();
    const money = '#,##0" đ"';
    const head = (ws: ExcelJS.Worksheet) => {
      const r = ws.getRow(1);
      r.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      r.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F766E' } };
      ws.views = [{ state: 'frozen', ySplit: 1 }];
    };

    const sum = wb.addWorksheet('Tổng quan');
    sum.columns = [{ header: 'Chỉ tiêu', key: 'k', width: 34 }, { header: 'Giá trị', key: 'v', width: 22 }];
    head(sum);
    sum.addRows([
      { k: 'Từ ngày', v: st.range.from },
      { k: 'Đến ngày', v: st.range.to },
      { k: 'Doanh thu (đã thu)', v: st.totals.revenue },
      { k: 'Số lượt khám', v: st.totals.visits },
      { k: 'Số bệnh nhân khác nhau', v: st.totals.uniquePatients },
      { k: 'Tổng hồ sơ bệnh nhân', v: st.totals.patients },
      { k: 'Bác sĩ đang hoạt động', v: st.totals.doctors },
    ]);
    sum.getCell('B4').numFmt = money;

    const day = wb.addWorksheet('Theo ngày');
    day.columns = [
      { header: 'Ngày', key: 'date', width: 14 },
      { header: 'Lượt khám', key: 'visits', width: 12 },
      { header: 'Doanh thu', key: 'revenue', width: 18, style: { numFmt: money } },
    ];
    head(day);
    day.addRows(st.byDay);
    const dl = day.rowCount;
    day.addRow({
      date: 'Tổng',
      visits: dl >= 2 ? { formula: `SUM(B2:B${dl})` } : 0,
      revenue: dl >= 2 ? { formula: `SUM(C2:C${dl})` } : 0,
    }).font = { bold: true };

    const doc = wb.addWorksheet('Theo bác sĩ');
    doc.columns = [{ header: 'Bác sĩ', key: 'name', width: 30 }, { header: 'Doanh thu', key: 'revenue', width: 18, style: { numFmt: money } }];
    head(doc);
    doc.addRows(st.byDoctor);

    const KIND: Record<string, string> = { EXAM: 'Khám', LAB: 'Cận lâm sàng', MEDICINE: 'Thuốc', IMAGING: 'Chẩn đoán hình ảnh' };
    const svc = wb.addWorksheet('Theo dịch vụ');
    svc.columns = [
      { header: 'Khoản', key: 'name', width: 36 },
      { header: 'Loại', key: 'kind', width: 16 },
      { header: 'Số lượng', key: 'quantity', width: 12 },
      { header: 'Doanh thu', key: 'revenue', width: 18, style: { numFmt: money } },
    ];
    head(svc);
    svc.addRows(st.byService.map((s) => ({ ...s, kind: KIND[s.kind] ?? s.kind })));

    const buf = await wb.xlsx.writeBuffer();
    const name = `bao-cao_${st.range.from}_${st.range.to}.xlsx`;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(Buffer.from(buf as ArrayBuffer));
  }

  // ---------- HT1 Nhật ký email ----------
  @Get('emails')
  emails(@Query('kind') kind?: string, @Query('take') take = '200') {
    return this.prisma.emailLog.findMany({ where: kind ? { kind } : {}, orderBy: { id: 'desc' }, take: Math.min(Number(take) || 200, 500) });
  }

  // ---------- Hóa đơn: duyệt hoàn tiền ----------
  @Get('invoices')
  invoices(@Query('status') status = InvoiceStatus.PAID) {
    return this.prisma.invoice.findMany({ where: { status }, include: invoiceInclude, orderBy: { paidAt: 'desc' }, take: 200 });
  }

  @Post('invoices/:id/refund')
  refund(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.billing.refund(user, id, body.reason);
  }

  // ---------- HT2 Nhật ký truy cập ----------
  @Get('audit')
  auditLogs(@Query('entity') entity?: string, @Query('action') action?: string, @Query('take') take = '300') {
    return this.prisma.auditLog.findMany({
      where: { ...(entity ? { entity } : {}), ...(action ? { action } : {}) },
      include: { account: { select: { email: true, role: true } } },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Number(take) || 300, 1000),
    });
  }
}

/** Đơn vị liều và số liều/đơn vị bán: giữ nguyên trường không truyền khi partial update; kiểm tra số hữu hạn dương. */
function doseFields(body: any, existing?: { doseUnit: string | null; dosesPerUnit: number | null }): { doseUnit?: string | null; dosesPerUnit?: number | null } {
  if (body.doseUnit === undefined && body.dosesPerUnit === undefined) return {};
  const rawUnit = body.doseUnit !== undefined ? body.doseUnit : existing?.doseUnit;
  const rawPer = body.dosesPerUnit !== undefined ? body.dosesPerUnit : existing?.dosesPerUnit;
  const unit = typeof rawUnit === 'string' ? rawUnit.trim() : '';
  if (!unit) return { doseUnit: null, dosesPerUnit: null };
  const per = Number(rawPer);
  if (!Number.isFinite(per) || per <= 0) throw new BadRequestException('Số liều trong 1 đơn vị bán phải là số dương hợp lệ');
  return { doseUnit: unit, dosesPerUnit: per };
}
