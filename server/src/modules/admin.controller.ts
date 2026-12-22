import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import ExcelJS from 'exceljs';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { InvoiceStatus, Role, VisitStatus } from '../common/constants';
import { lockRow } from '../common/db-locks';
import { RealtimeGateway } from '../common/realtime';
import { dateOnly, dateToStr, localDayEndExclusive, localDayStart, nonNegInt, optPhone, optStr, parseHhMm, posInt, reqArr, reqStr, safeJsonParse, todayStr } from '../common/util';
import { BillingService, invoiceInclude } from './billing.service';

const STAFF_ROLES: string[] = [Role.RECEPTIONIST, Role.DOCTOR, Role.PHARMACIST, Role.ADMIN];
const DOCTOR_TYPES = ['EXAM', 'LAB'];
const ROOM_TYPES = ['EXAM', 'LAB'];
const ROOM_STATUSES = ['ACTIVE', 'INACTIVE'];
const SERVICE_TYPES = ['EXAM', 'LAB', 'IMAGING'];

@Roles(Role.ADMIN)
@Controller('admin')
export class AdminController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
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
    const role = reqStr(body?.role, 'Chọn vai trò', 30);
    if (!STAFF_ROLES.includes(role)) throw new BadRequestException('Vai trò không hợp lệ');
    const email = reqStr(body?.email, 'Nhập email', 254).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Email không hợp lệ');
    if (await this.prisma.account.findUnique({ where: { email } })) throw new BadRequestException('Email đã tồn tại');
    const phone = optPhone(body?.phone);
    if (phone && (await this.prisma.account.findFirst({ where: { phone } }))) throw new BadRequestException('Số điện thoại đã tồn tại');
    const password = typeof body?.password === 'string' ? body.password : '';
    if (password.length < 6) throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    const doctorType = role === Role.DOCTOR ? (body?.doctorType || 'EXAM') : null;
    if (doctorType && !DOCTOR_TYPES.includes(doctorType)) throw new BadRequestException('Loại bác sĩ không hợp lệ');
    const specialtyId = role === Role.DOCTOR && body?.specialtyId ? posInt(body.specialtyId, 'Chuyên khoa') : null;

    const s = await this.prisma.staff.create({
      data: {
        fullName: reqStr(body?.fullName, 'Nhập họ tên', 200),
        title: optStr(body?.title, 100),
        licenseNo: role === Role.DOCTOR ? optStr(body?.licenseNo, 100) : null,
        doctorType,
        specialty: specialtyId ? { connect: { id: specialtyId } } : undefined,
        account: { create: { email, phone, role, passwordHash: await bcrypt.hash(password, 10) } },
      },
    });
    await this.audit.log(user, 'CREATE', 'Staff', s.id, undefined, { ...body, password: undefined });
    return s;
  }

  @Put('staff/:id')
  async updateStaff(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.staff.findUniqueOrThrow({ where: { id }, include: { account: true } });
    const role = body?.role !== undefined ? reqStr(body.role, 'Vai trò không hợp lệ', 30) : before.account.role;
    if (!STAFF_ROLES.includes(role)) throw new BadRequestException('Vai trò không hợp lệ');
    if (before.accountId === user.accountId && role !== Role.ADMIN) {
      throw new BadRequestException('Không thể tự hạ quyền quản trị của chính mình');
    }
    const phone = body?.phone !== undefined ? optPhone(body.phone) : before.account.phone;
    if (phone && phone !== before.account.phone) {
      const dup = await this.prisma.account.findFirst({ where: { phone, id: { not: before.accountId } } });
      if (dup) throw new BadRequestException('Số điện thoại đã tồn tại');
    }
    const password = body?.password !== undefined && body?.password !== '' ? body.password : undefined;
    if (password !== undefined && (typeof password !== 'string' || password.length < 6)) {
      throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    }
    const doctorType = role === Role.DOCTOR ? (body?.doctorType ?? before.doctorType ?? 'EXAM') : null;
    if (doctorType && !DOCTOR_TYPES.includes(doctorType)) throw new BadRequestException('Loại bác sĩ không hợp lệ');
    const specialtyUpdate =
      role !== Role.DOCTOR
        ? { disconnect: true }
        : body?.specialtyId === undefined
          ? undefined
          : body.specialtyId
            ? { connect: { id: posInt(body.specialtyId, 'Chuyên khoa') } }
            : { disconnect: true };

    const s = await this.prisma.staff.update({
      where: { id },
      data: {
        fullName: body?.fullName !== undefined ? reqStr(body.fullName, 'Nhập họ tên', 200) : before.fullName,
        title: body?.title !== undefined ? optStr(body.title, 100) : before.title,
        licenseNo: role === Role.DOCTOR ? (body?.licenseNo !== undefined ? optStr(body.licenseNo, 100) : before.licenseNo) : null,
        doctorType,
        specialty: specialtyUpdate,
        account: {
          update: {
            role,
            phone,
            ...(password ? { passwordHash: await bcrypt.hash(password, 10) } : {}),
          },
        },
      },
    });
    if (role !== before.account.role || password) this.realtime.disconnectAccount(before.accountId);
    await this.audit.log(
      user,
      'UPDATE',
      'Staff',
      id,
      { fullName: before.fullName, role: before.account.role, doctorType: before.doctorType },
      { fullName: s.fullName, role, doctorType, password: password ? '***' : undefined },
    );
    return s;
  }

  /** Nhân sự đã phát sinh giao dịch chỉ được khóa, không xóa. */
  @Post('staff/:id/lock')
  async lock(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { locked: boolean }) {
    const s = await this.prisma.staff.findUniqueOrThrow({ where: { id } });
    if (s.accountId === user.accountId) throw new BadRequestException('Không thể tự khóa tài khoản của mình');
    const locked = Boolean(body?.locked);
    await this.prisma.staff.update({
      where: { id },
      data: { active: !locked, account: { update: { status: locked ? 'LOCKED' : 'ACTIVE', failedLogins: 0, lockedUntil: null } } },
    });
    if (locked) this.realtime.disconnectAccount(s.accountId);
    await this.audit.log(user, locked ? 'LOCK' : 'UNLOCK', 'Staff', id, { active: s.active }, { active: !locked, staff: s.fullName });
    return { ok: true };
  }

  // ---------- Chuyên khoa, phòng ----------
  @Post('specialties')
  async createSpecialty(@CurrentUser() user: AuthUser, @Body() body: any) {
    const s = await this.prisma.specialty.create({
      data: { name: reqStr(body?.name, 'Nhập tên chuyên khoa', 200), description: optStr(body?.description, 500), isClinical: body?.isClinical !== false },
    });
    await this.audit.log(user, 'CREATE', 'Specialty', s.id, undefined, s);
    return s;
  }

  @Put('specialties/:id')
  async updateSpecialty(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.specialty.findUniqueOrThrow({ where: { id } });
    const s = await this.prisma.specialty.update({
      where: { id },
      data: {
        name: body?.name !== undefined ? reqStr(body.name, 'Nhập tên chuyên khoa', 200) : before.name,
        description: body?.description !== undefined ? optStr(body.description, 500) : before.description,
        isClinical: body?.isClinical !== undefined ? Boolean(body.isClinical) : before.isClinical,
      },
    });
    await this.audit.log(user, 'UPDATE', 'Specialty', id, before, s);
    return s;
  }

  @Post('rooms')
  async createRoom(@CurrentUser() user: AuthUser, @Body() body: any) {
    const type = body?.type ?? 'EXAM';
    if (!ROOM_TYPES.includes(type)) throw new BadRequestException('Loại phòng không hợp lệ');
    const r = await this.prisma.room.create({
      data: { code: reqStr(body?.code, 'Nhập số phòng', 50), type, specialtyId: posInt(body?.specialtyId, 'Chuyên khoa') },
    });
    await this.audit.log(user, 'CREATE', 'Room', r.id, undefined, r);
    return r;
  }

  @Put('rooms/:id')
  async updateRoom(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.room.findUniqueOrThrow({ where: { id } });
    const type = body?.type !== undefined ? body.type : before.type;
    if (!ROOM_TYPES.includes(type)) throw new BadRequestException('Loại phòng không hợp lệ');
    const status = body?.status !== undefined ? body.status : before.status;
    if (!ROOM_STATUSES.includes(status)) throw new BadRequestException('Trạng thái phòng không hợp lệ');
    const r = await this.prisma.room.update({
      where: { id },
      data: {
        code: body?.code !== undefined ? reqStr(body.code, 'Nhập số phòng', 50) : before.code,
        type,
        status,
        specialtyId: body?.specialtyId !== undefined ? posInt(body.specialtyId, 'Chuyên khoa') : before.specialtyId,
      },
    });
    await this.audit.log(user, 'UPDATE', 'Room', id, before, r);
    return r;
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
    const staffId = posInt(body?.staffId, 'Nhân viên');
    const roomId = posInt(body?.roomId, 'Phòng');
    const [sh, sm] = parseHhMm(body?.startTime, 'Giờ bắt đầu');
    const [eh, em] = parseHhMm(body?.endTime, 'Giờ kết thúc');
    const startMin = sh * 60 + sm;
    const endMin = eh * 60 + em;
    if (startMin >= endMin) throw new BadRequestException('Giờ bắt đầu phải trước giờ kết thúc');
    const startTime = body.startTime;
    const endTime = body.endTime;

    const from = dateOnly(body?.from);
    const to = dateOnly(body?.to ?? body?.from);
    if (from > to) throw new BadRequestException('Ngày bắt đầu phải nhỏ hơn hoặc bằng ngày kết thúc');
    const daysCount = Math.round((to.getTime() - from.getTime()) / 86400_000) + 1;
    if (daysCount > 90) throw new BadRequestException('Chỉ được xếp lịch tối đa 90 ngày mỗi lần');

    let weekdays: number[];
    if (body?.weekdays == null) {
      weekdays = [0, 1, 2, 3, 4, 5, 6];
    } else {
      const arr = reqArr(body.weekdays, 'Danh sách thứ trong tuần không hợp lệ');
      if (arr.length === 0) throw new BadRequestException('Chọn ít nhất một thứ trong tuần');
      weekdays = arr.map((x) => {
        const n = nonNegInt(x, 'Thứ');
        if (n > 6) throw new BadRequestException('Thứ trong tuần phải từ 0 (CN) đến 6 (T7)');
        return n;
      });
    }

    const [staff, room] = await Promise.all([
      this.prisma.staff.findUnique({ where: { id: staffId }, include: { account: { select: { role: true, status: true } } } }),
      this.prisma.room.findUnique({ where: { id: roomId } }),
    ]);
    if (!staff || !staff.active || staff.account.status !== 'ACTIVE' || staff.account.role !== Role.DOCTOR) {
      throw new BadRequestException('Chỉ xếp ca cho bác sĩ đang hoạt động');
    }
    if (!room || room.status !== 'ACTIVE') {
      throw new BadRequestException('Phòng không tồn tại hoặc đã ngừng hoạt động');
    }
    if (staff.doctorType === 'LAB' && room.type !== 'LAB') {
      throw new BadRequestException('Bác sĩ cận lâm sàng chỉ được xếp vào phòng cận lâm sàng');
    }
    if (staff.doctorType === 'EXAM' && room.type !== 'EXAM') {
      throw new BadRequestException('Bác sĩ khám chỉ được xếp vào phòng khám');
    }

    const { created, conflicts } = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Staff', staffId);
      await lockRow(tx, 'Room', roomId);
      const made: unknown[] = [];
      const clashDays: string[] = [];
      for (let d = from; d <= to; d = new Date(d.getTime() + 86400_000)) {
        if (!weekdays.includes(d.getUTCDay())) continue;
        const overlapping = await tx.workSchedule.findMany({ where: { date: d, OR: [{ staffId }, { roomId }] } });
        const clash = overlapping.find((s) => {
          const [osH, osM] = parseHhMm(s.startTime);
          const [oeH, oeM] = parseHhMm(s.endTime);
          return osH * 60 + osM < endMin && startMin < oeH * 60 + oeM;
        });
        if (clash) {
          clashDays.push(dateToStr(d));
          continue;
        }
        made.push(await tx.workSchedule.create({ data: { staffId, roomId, date: d, startTime, endTime } }));
      }
      return { created: made.length, conflicts: clashDays };
    });

    await this.audit.log(user, 'CREATE', 'WorkSchedule', staffId, undefined, { count: created, conflicts });
    return { created, conflicts };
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
  async createMedicine(@CurrentUser() user: AuthUser, @Body() body: any) {
    const m = await this.prisma.medicine.create({
      data: {
        name: reqStr(body?.name, 'Nhập tên thuốc', 200),
        activeIngredient: reqStr(body?.activeIngredient, 'Nhập hoạt chất', 200),
        strength: optStr(body?.strength, 100),
        unit: reqStr(body?.unit, 'Nhập đơn vị', 50),
        ...doseFields(body),
        price: nonNegInt(body?.price ?? 0, 'Giá bán'),
        minStock: nonNegInt(body?.minStock ?? 0, 'Tồn tối thiểu'),
      },
    });
    await this.audit.log(user, 'CREATE', 'Medicine', m.id, undefined, m);
    return m;
  }

  @Put('medicines/:id')
  async updateMedicine(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.medicine.findUniqueOrThrow({ where: { id } });
    const m = await this.prisma.medicine.update({
      where: { id },
      data: {
        name: body?.name !== undefined ? reqStr(body.name, 'Nhập tên thuốc', 200) : before.name,
        activeIngredient: body?.activeIngredient !== undefined ? reqStr(body.activeIngredient, 'Nhập hoạt chất', 200) : before.activeIngredient,
        strength: body?.strength !== undefined ? optStr(body.strength, 100) : before.strength,
        unit: body?.unit !== undefined ? reqStr(body.unit, 'Nhập đơn vị', 50) : before.unit,
        ...doseFields(body, before),
        price: body?.price === undefined ? undefined : nonNegInt(body.price, 'Giá bán'),
        minStock: body?.minStock === undefined ? undefined : nonNegInt(body.minStock ?? 0, 'Tồn tối thiểu'), // xóa trống ô = 0, như lúc thêm mới
        active: body?.active !== undefined ? Boolean(body.active) : undefined,
      },
    });
    await this.audit.log(user, 'UPDATE', 'Medicine', id, before, m);
    return m;
  }

  // ---------- QT4 Dịch vụ và giá (lưu lịch sử giá) ----------
  private async assertLabRoomForService(type: string, roomId: number | null) {
    if (type !== 'LAB' && type !== 'IMAGING') return;
    if (!roomId) throw new BadRequestException('Dịch vụ cận lâm sàng phải được gán phòng thực hiện');
    const room = await this.prisma.room.findUnique({ where: { id: roomId } });
    if (!room || room.type !== 'LAB' || room.status !== 'ACTIVE') {
      throw new BadRequestException('Phòng thực hiện phải là phòng cận lâm sàng đang hoạt động');
    }
  }

  @Get('services')
  services() {
    return this.prisma.service.findMany({ include: { specialty: true, room: true }, orderBy: [{ type: 'asc' }, { name: 'asc' }] });
  }

  @Post('services')
  async createService(@CurrentUser() user: AuthUser, @Body() body: any) {
    const type = body?.type ?? 'EXAM';
    if (!SERVICE_TYPES.includes(type)) throw new BadRequestException('Loại dịch vụ không hợp lệ');
    const price = nonNegInt(body?.price ?? 0, 'Giá dịch vụ');
    const specialtyId = body?.specialtyId ? posInt(body.specialtyId, 'Chuyên khoa') : null;
    const roomId = body?.roomId ? posInt(body.roomId, 'Phòng thực hiện') : null;
    await this.assertLabRoomForService(type, roomId);
    const s = await this.prisma.service.create({
      data: {
        name: reqStr(body?.name, 'Nhập tên dịch vụ', 200),
        type,
        price,
        specialtyId,
        roomId,
        priceHistory: JSON.stringify([{ price, from: new Date() }]),
      },
    });
    await this.audit.log(user, 'CREATE', 'Service', s.id, undefined, s);
    return s;
  }

  @Put('services/:id')
  async updateService(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const before = await this.prisma.service.findUniqueOrThrow({ where: { id } });
    const history = safeJsonParse<any[]>(before.priceHistory, []);
    const safeHist = Array.isArray(history) ? history : [];
    const type = body?.type !== undefined ? body.type : before.type;
    if (!SERVICE_TYPES.includes(type)) throw new BadRequestException('Loại dịch vụ không hợp lệ');
    const price = body?.price === undefined ? before.price : nonNegInt(body.price, 'Giá dịch vụ');
    if (price !== before.price) safeHist.push({ price, from: new Date() });
    const specialtyId = body?.specialtyId === undefined ? before.specialtyId : body.specialtyId ? posInt(body.specialtyId, 'Chuyên khoa') : null;
    const roomId = body?.roomId === undefined ? before.roomId : body.roomId ? posInt(body.roomId, 'Phòng thực hiện') : null;
    const active = body?.active !== undefined ? Boolean(body.active) : before.active;
    if (active) await this.assertLabRoomForService(type, roomId);

    const s = await this.prisma.service.update({
      where: { id },
      data: {
        name: body?.name !== undefined ? reqStr(body.name, 'Nhập tên dịch vụ', 200) : before.name,
        type,
        price,
        active,
        specialtyId,
        roomId,
        priceHistory: JSON.stringify(safeHist),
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
    if (start > end) throw new BadRequestException('Từ ngày phải nhỏ hơn hoặc bằng đến ngày');
    const daysCount = Math.round((end.getTime() - start.getTime()) / 86400_000) + 1;
    if (daysCount > 366) throw new BadRequestException('Khoảng thống kê tối đa 366 ngày');
    const fromStr = dateToStr(start);
    const toStr = dateToStr(end);

    const [invoices, visits, patients, doctors] = await Promise.all([
      this.prisma.invoice.findMany({
        where: { status: InvoiceStatus.PAID, paidAt: { gte: localDayStart(fromStr), lt: localDayEndExclusive(toStr) } },
        include: { items: true, visit: { select: { doctorId: true, doctor: { select: { fullName: true } } } } },
      }),
      this.prisma.visit.findMany({ where: { date: { gte: start, lte: end }, status: { not: VisitStatus.CANCELLED } }, select: { date: true, patientId: true } }),
      this.prisma.patient.count(),
      this.prisma.staff.count({ where: { account: { role: Role.DOCTOR }, active: true } }),
    ]);

    const byDay = new Map<string, { date: string; revenue: number; visits: number }>();
    for (let d = start; d <= end; d = new Date(d.getTime() + 86400_000)) byDay.set(dateToStr(d), { date: dateToStr(d), revenue: 0, visits: 0 });
    const byDoctor = new Map<number, { id: number; name: string; revenue: number }>();
    const byService = new Map<string, { name: string; kind: string; quantity: number; revenue: number }>();
    let revenue = 0;
    let totalDiscount = 0;
    for (const inv of invoices) {
      const net = inv.total - inv.discount;
      revenue += net;
      totalDiscount += inv.discount;
      const key = todayStr(inv.paidAt!);
      const row = byDay.get(key);
      if (row) row.revenue += net;
      const docId = inv.visit.doctorId;
      const docEntry = byDoctor.get(docId) ?? { id: docId, name: inv.visit.doctor.fullName, revenue: 0 };
      docEntry.revenue += net;
      byDoctor.set(docId, docEntry);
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
      totals: {
        revenue,
        grossRevenue: revenue + totalDiscount,
        discount: totalDiscount,
        visits: visits.length,
        uniquePatients: new Set(visits.map((v) => v.patientId)).size,
        patients,
        doctors,
      },
      byDay: [...byDay.values()],
      byDoctor: [...byDoctor.values()].sort((a, b) => b.revenue - a.revenue),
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
      { k: 'Tổng giảm giá', v: st.totals.discount },
      { k: 'Số lượt khám', v: st.totals.visits },
      { k: 'Số bệnh nhân khác nhau', v: st.totals.uniquePatients },
      { k: 'Tổng hồ sơ bệnh nhân', v: st.totals.patients },
      { k: 'Bác sĩ đang hoạt động', v: st.totals.doctors },
    ]);
    sum.getCell('B4').numFmt = money;
    sum.getCell('B5').numFmt = money;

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
      { header: 'Doanh thu (chưa trừ giảm giá)', key: 'revenue', width: 22, style: { numFmt: money } },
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
    const limit = Math.min(posInt(take, 'take'), 500);
    return this.prisma.emailLog.findMany({ where: kind ? { kind } : {}, orderBy: { id: 'desc' }, take: limit });
  }

  // ---------- Hóa đơn: duyệt hoàn tiền ----------
  @Get('invoices')
  invoices(@Query('status') status = InvoiceStatus.PAID) {
    return this.prisma.invoice.findMany({ where: { status }, include: invoiceInclude, orderBy: { paidAt: 'desc' }, take: 200 });
  }

  @Post('invoices/:id/refund')
  refund(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.billing.refund(user, id, body?.reason);
  }

  @Get('payments/needs-refund')
  needsRefund() {
    return this.billing.needsRefund();
  }

  @Post('payments/:id/resolve-refund')
  resolveRefund(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string }) {
    return this.billing.resolveNeedsRefund(user, id, body?.reason);
  }

  // ---------- HT2 Nhật ký truy cập ----------
  @Get('audit')
  async auditLogs(@Query('entity') entity?: string, @Query('action') action?: string, @Query('take') take = '300') {
    const limit = Math.min(posInt(take, 'take'), 1000);
    const rows = await this.prisma.auditLog.findMany({
      where: { ...(entity ? { entity } : {}), ...(action ? { action } : {}) },
      include: { account: { select: { email: true, role: true } } },
      orderBy: { id: 'desc' }, // thao tác vừa làm luôn ở đầu, kể cả khi dữ liệu demo dời ngày có mốc giờ muộn hơn hiện tại
      take: limit,
    });
    // Nội dung bệnh án không gửi kèm danh sách: phải mở từng dòng để lần đọc đó được ghi lại.
    return rows.map((r) => (isClinicalLog(r) ? { ...r, oldValue: null, newValue: null, clinical: true } : r));
  }

  /** Mở chi tiết một dòng nhật ký. Dòng có nội dung bệnh án thì ghi lại quản trị viên nào đã đọc, của bệnh nhân nào. */
  @Get('audit/:id')
  async auditDetail(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const row = await this.prisma.auditLog.findUnique({ where: { id } });
    if (!row) throw new NotFoundException('Không tìm thấy dòng nhật ký');
    if (isClinicalLog(row)) {
      const patient = await this.clinicalPatient(row.entity, Number(row.entityId));
      await this.audit.log(user, 'VIEW', row.entity, row.entityId ?? undefined, undefined, {
        ...(patient ? { patient: `${patient.code} · ${patient.fullName}` } : {}),
        source: `Kiểm tra chéo qua Nhật ký truy cập, dòng #${id}`,
      });
    }
    return { id, oldValue: row.oldValue, newValue: row.newValue };
  }

  /** Bệnh án và lượt khám ghi nhật ký theo mã lượt khám; đơn thuốc, chỉ định ghi theo mã của chính nó. */
  private async clinicalPatient(entity: string, id: number) {
    if (!Number.isInteger(id)) return null;
    const visit =
      entity === 'Prescription' ? { prescription: { id } } : entity === 'LabOrder' ? { labOrders: { some: { id } } } : { id };
    const v = await this.prisma.visit.findFirst({ where: visit, select: { patient: { select: { code: true, fullName: true } } } });
    return v?.patient ?? null;
  }
}

/** Dòng nhật ký có nội dung bệnh án, đơn thuốc, cận lâm sàng. Dòng "Xem" chỉ có tên bệnh nhân nên không tính. */
export function isClinicalLog(r: { action: string; entity: string }): boolean {
  if (r.action === 'VIEW') return false;
  return ['MedicalRecord', 'Prescription', 'LabOrder'].includes(r.entity) || ['ORDER_LAB', 'PRESCRIBE'].includes(r.action);
}

/** Đơn vị liều và số liều/đơn vị bán: giữ nguyên trường không truyền khi partial update; kiểm tra số hữu hạn dương. */
function doseFields(body: any, existing?: { doseUnit: string | null; dosesPerUnit: number | null }): { doseUnit?: string | null; dosesPerUnit?: number | null } {
  if (body?.doseUnit === undefined && body?.dosesPerUnit === undefined) return {};
  const rawUnit = body.doseUnit !== undefined ? body.doseUnit : existing?.doseUnit;
  const rawPer = body.dosesPerUnit !== undefined ? body.dosesPerUnit : existing?.dosesPerUnit;
  const unit = typeof rawUnit === 'string' ? rawUnit.trim() : '';
  if (!unit) return { doseUnit: null, dosesPerUnit: null };
  const per = Number(rawPer);
  if (!Number.isFinite(per) || per <= 0 || per > 100000) throw new BadRequestException('Số liều trong 1 đơn vị bán phải là số dương hợp lệ');
  return { doseUnit: unit, dosesPerUnit: per };
}
