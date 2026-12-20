import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { CHRONIC_ICD_PREFIXES, LabStatus, Priority, Role, Rules, VisitStatus } from '../common/constants';
import { dateOnly, localDayStart, nonNegInt, posInt, rxQuantity, todayStr } from '../common/util';
import { QueueService } from './queue.service';
import { BillingService } from './billing.service';
import { AppointmentService } from './appointment.service';
import { historyQuery } from './patient.controller';
import { encryptBuffer } from '../common/crypto';

export const UPLOAD_DIR = path.resolve(__dirname, '..', '..', 'uploads');

interface RxItemInput {
  medicineId: number;
  dosePerTime: number;
  timesPerDay: number;
  days: number;
  usage?: string;
  overrideReason?: string;
}

@Roles(Role.DOCTOR)
@Controller('doctor')
export class DoctorController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly queue: QueueService,
    private readonly billing: BillingService,
    private readonly appts: AppointmentService,
    private readonly audit: AuditService,
  ) {}

  private async myVisit(user: AuthUser, id: number) {
    const v = await this.prisma.visit.findUnique({ where: { id }, include: { record: true, patient: true } });
    if (!v) throw new NotFoundException('Không tìm thấy lượt khám');
    if (v.doctorId !== user.staffId) throw new ForbiddenException('Lượt khám này không thuộc bác sĩ');
    return v;
  }

  private requireInExam(v: { status: string }) {
    if (v.status !== VisitStatus.IN_EXAM) throw new BadRequestException('Lượt khám không ở trạng thái Đang khám');
  }

  // ---------- BS1 Xem danh sách chờ ----------
  @Get('queue')
  async myQueue(@CurrentUser() user: AuthUser, @Query('date') date = todayStr()) {
    const doctorId = user.staffId!;
    const [waiting, others] = await Promise.all([
      this.queue.waitingFor(doctorId, date),
      this.prisma.visit.findMany({
        where: { doctorId, date: dateOnly(date), status: { not: VisitStatus.WAITING } },
        include: { patient: true, room: true },
        orderBy: { arrivedAt: 'asc' },
      }),
    ]);
    return { waiting, others };
  }

  @Post('visits/:id/call')
  async call(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const v = await this.myVisit(user, id);
    if (v.status !== VisitStatus.WAITING) throw new BadRequestException('Bệnh nhân không ở trạng thái chờ khám');
    return this.prisma.$transaction(async (tx) => {
      const busy = await tx.visit.findFirst({ where: { doctorId: user.staffId, status: VisitStatus.IN_EXAM, id: { not: id } } });
      if (busy) throw new BadRequestException('Bác sĩ đang khám một bệnh nhân khác. Hãy kết thúc hoặc chuyển trạng thái lượt đó trước.');
      const claimed = await tx.visit.updateMany({
        where: { id, doctorId: user.staffId, status: VisitStatus.WAITING },
        data: { status: VisitStatus.IN_EXAM, startedAt: v.startedAt ?? new Date() },
      });
      if (claimed.count === 0) throw new BadRequestException('Bệnh nhân không ở trạng thái chờ khám');
      return tx.visit.findUniqueOrThrow({ where: { id } });
    });
  }

  @Post('call-next')
  async callNext(@CurrentUser() user: AuthUser) {
    const [next] = await this.queue.waitingFor(user.staffId!);
    if (!next) throw new BadRequestException('Không còn bệnh nhân chờ');
    return this.call(user, next.id);
  }

  // ---------- BS2 Xem bệnh sử ----------
  @Get('visits/:id')
  async visit(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.myVisit(user, id);
    const visit = await this.prisma.visit.findUniqueOrThrow({
      where: { id },
      include: {
        patient: true,
        room: true,
        record: true,
        labOrders: { include: { service: true, room: true }, orderBy: { id: 'asc' } },
        prescription: { include: { items: { include: { medicine: true } } } },
        invoices: true,
        appointment: true,
      },
    });
    const history = (await historyQuery(this.prisma, visit.patientId)).filter((h) => h.id !== id && h.status === VisitStatus.COMPLETED);
    // Thuốc đang dùng: đơn của các lượt trước mà còn trong số ngày dùng.
    const now = Date.now();
    const currentMeds = history.flatMap((h) =>
      (h.prescription?.items ?? [])
        .filter((it) => h.prescription!.createdAt.getTime() + it.days * 86400_000 > now)
        .map((it) => ({ name: it.medicine.name, activeIngredient: it.medicine.activeIngredient, until: new Date(h.prescription!.createdAt.getTime() + it.days * 86400_000) })),
    );
    await this.audit.log(user, 'VIEW', 'MedicalRecord', id, undefined, { patient: `${visit.patient.code} · ${visit.patient.fullName}` });
    return { visit, history, currentMeds };
  }

  // ---------- BS3 Ghi bệnh án ----------
  @Put('visits/:id/record')
  async saveRecord(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: any) {
    const v = await this.myVisit(user, id);
    if (v.record?.locked) throw new BadRequestException('Bệnh án đã khóa, chỉ được thêm bản bổ sung');
    this.requireInExam(v);
    const pulse = body.pulse === '' || body.pulse == null ? null : nonNegInt(body.pulse, 'Mạch');
    if (pulse !== null && (pulse < 20 || pulse > 250)) throw new BadRequestException('Mạch phải từ 20 đến 250 lần/phút');
    const temperature = body.temperature === '' || body.temperature == null ? null : Number(body.temperature);
    if (temperature !== null && (!Number.isFinite(temperature) || temperature < 30 || temperature > 45)) throw new BadRequestException('Nhiệt độ không hợp lệ (30–45°C)');
    const weight = body.weight === '' || body.weight == null ? null : Number(body.weight);
    if (weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > 500)) throw new BadRequestException('Cân nặng không hợp lệ');
    const data = {
      pulse,
      temperature,
      bloodPressure: body.bloodPressure || null,
      weight,
      symptoms: body.symptoms || null,
      icd10: body.icd10 ? String(body.icd10).toUpperCase().trim() : null,
      diagnosis: body.diagnosis || null,
      advice: body.advice || null,
    };
    const rec = await this.prisma.medicalRecord.upsert({ where: { visitId: id }, create: { ...data, visitId: id }, update: data });
    await this.audit.log(user, 'UPDATE', 'MedicalRecord', id, v.record ?? undefined, rec);
    return rec;
  }

  /** Bổ sung sau khi khóa: bản ghi đính kèm có tên người sửa và lý do. */
  @Post('visits/:id/addendum')
  async addendum(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string; text: string }) {
    const v = await this.myVisit(user, id);
    if (!v.record?.locked) throw new BadRequestException('Bệnh án chưa khóa, hãy sửa trực tiếp');
    if (!body.reason?.trim() || !body.text?.trim()) throw new BadRequestException('Nhập lý do và nội dung bổ sung');
    const list = JSON.parse(v.record.addenda ?? '[]');
    list.push({ at: new Date(), by: user.name, reason: body.reason, text: body.text });
    await this.audit.log(user, 'ADDENDUM', 'MedicalRecord', id, undefined, body);
    return this.prisma.medicalRecord.update({ where: { visitId: id }, data: { addenda: JSON.stringify(list) } });
  }

  // ---------- BS4 Chỉ định cận lâm sàng ----------
  @Post('visits/:id/lab-orders')
  async orderLabs(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { serviceIds: number[] }) {
    const v = await this.myVisit(user, id);
    this.requireInExam(v);
    const ids = (body.serviceIds ?? []).map(Number);
    if (!ids.length) throw new BadRequestException('Chọn ít nhất một dịch vụ');
    const services = await this.prisma.service.findMany({ where: { id: { in: ids }, active: true, type: { in: ['LAB', 'IMAGING'] } } });
    if (services.length !== ids.length) throw new BadRequestException('Có dịch vụ không hợp lệ hoặc đã ngừng');
    return this.prisma.$transaction(async (tx) => {
      // Chiếm quyền chuyển trạng thái nguyên tử: chống bấm đúp tạo 2 hóa đơn CLS trùng.
      const claimed = await tx.visit.updateMany({ where: { id, status: VisitStatus.IN_EXAM }, data: { status: VisitStatus.AWAITING_LAB_PAYMENT } });
      if (claimed.count === 0) throw new BadRequestException('Lượt khám không ở trạng thái Đang khám');
      const orders: { id: number }[] = [];
      for (const s of services) orders.push(await tx.labOrder.create({ data: { visitId: id, serviceId: s.id, roomId: s.roomId } }));
      const invoice = await this.billing.createLabInvoice(tx, id, orders.map((o) => o.id));
      return { orders, invoice };
    });
  }

  // ---------- BS6 Kê đơn thuốc ----------
  @Put('visits/:id/prescription')
  async prescribe(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { note?: string; items: RxItemInput[] }) {
    const v = await this.myVisit(user, id);
    this.requireInExam(v);
    const items = body.items ?? [];
    const medIds = items.map((i, idx) => posInt(i.medicineId, `Dòng ${idx + 1} thuốc`));
    const meds = await this.prisma.medicine.findMany({
      where: { id: { in: medIds } },
      include: { lots: { where: { quantity: { gt: 0 }, expiry: { gte: dateOnly(todayStr()) } } } },
    });
    const chronic = CHRONIC_ICD_PREFIXES.some((p) => v.record?.icd10?.startsWith(p));
    const maxDays = chronic ? Rules.MAX_RX_DAYS_CHRONIC : Rules.MAX_RX_DAYS;
    const allergies = (v.patient.allergies ?? '').toLowerCase();
    const warnings: { index: number; message: string }[] = [];
    const seenIngredient = new Map<string, number>();
    // Trừ dồn tồn khả dụng khi bác sĩ kê nhiều dòng trùng cùng medicineId.
    const remainingByMed = new Map<number, number>();
    for (const m of meds) {
      remainingByMed.set(m.id, Math.max(0, m.lots.reduce((s, l) => s + l.quantity, 0) - m.reserved));
    }

    const rows = items.map((it, index) => {
      const med = meds.find((m) => m.id === medIds[index]);
      if (!med || !med.active) throw new BadRequestException(`Dòng ${index + 1}: thuốc không hợp lệ hoặc đã ngừng`);
      const dose = Number(it.dosePerTime);
      const times = posInt(it.timesPerDay, `Dòng ${index + 1}: số lần/ngày`);
      const days = posInt(it.days, `Dòng ${index + 1}: số ngày`);
      if (!Number.isFinite(dose) || dose <= 0 || dose > 10000) throw new BadRequestException(`Dòng ${index + 1}: liều mỗi lần không hợp lệ`);
      if (times > 24) throw new BadRequestException(`Dòng ${index + 1}: số lần/ngày tối đa 24`);
      if (days > maxDays) throw new BadRequestException(`Dòng ${index + 1}: tối đa ${maxDays} ngày${chronic ? '' : ' (90 ngày chỉ áp dụng cho bệnh mạn tính theo mã ICD-10)'}`);

      // Quy tắc kê đơn 1: cảnh báo trùng hoạt chất hoặc trùng dị ứng; kê tiếp phải ghi lý do.
      const ing = med.activeIngredient.toLowerCase();
      const msgs: string[] = [];
      if (seenIngredient.has(ing)) msgs.push(`trùng hoạt chất ${med.activeIngredient} với dòng ${seenIngredient.get(ing)! + 1}`);
      else seenIngredient.set(ing, index);
      if (allergies && (allergies.includes(ing) || allergies.includes(med.name.toLowerCase()))) msgs.push(`bệnh nhân dị ứng ${med.activeIngredient}`);
      if (msgs.length) {
        warnings.push({ index, message: `Dòng ${index + 1}: ${msgs.join('; ')}` });
      }

      // Quy tắc kê đơn 3: vượt tồn kho thì phần thiếu là mua ngoài.
      const quantity = rxQuantity(dose, times, days, med.dosesPerUnit);
      if (!Number.isSafeInteger(quantity) || quantity > 100000) throw new BadRequestException(`Dòng ${index + 1}: số lượng thuốc quá lớn`);
      const available = remainingByMed.get(med.id) ?? 0;
      const clinicQuantity = Math.min(quantity, available);
      remainingByMed.set(med.id, available - clinicQuantity);
      return {
        medicineId: med.id,
        dosePerTime: dose,
        timesPerDay: times,
        days,
        quantity,
        clinicQuantity,
        outsideQuantity: quantity - clinicQuantity,
        usage: it.usage || `Ngày ${times} lần, mỗi lần ${dose} ${med.doseUnit || med.unit}`,
        overrideReason: msgs.length ? it.overrideReason?.trim() || null : null,
      };
    });

    const missing = warnings.filter((w) => !rows[w.index].overrideReason);
    if (missing.length) {
      throw new BadRequestException({ message: 'Cần ghi lý do để kê tiếp thuốc có cảnh báo', warnings: missing });
    }

    const rx = await this.prisma.$transaction(async (tx) => {
      const existing = await tx.prescription.findUnique({ where: { visitId: id } });
      if (existing) await tx.prescription.delete({ where: { id: existing.id } });
      if (!rows.length) return null;
      return tx.prescription.create({
        data: { visitId: id, note: body.note || null, items: { create: rows } },
        include: { items: { include: { medicine: true } } },
      });
    });
    await this.audit.log(user, 'PRESCRIBE', 'Prescription', id, undefined, rows);
    return { prescription: rx, warnings };
  }

  // ---------- Kết thúc khám + BS7 Hẹn tái khám ----------
  @Post('visits/:id/finish')
  async finish(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { followUp?: { date: string; slot: string } }) {
    const v = await this.myVisit(user, id);
    this.requireInExam(v);
    if (!v.record?.diagnosis) throw new BadRequestException('Cần ghi chẩn đoán trước khi kết thúc khám');

    const { invoice, followUp } = await this.prisma.$transaction(async (tx) => {
      // Chiếm quyền kết thúc khám nguyên tử: chống bấm đúp tạo 2 hóa đơn cuối lượt trùng.
      const claimed = await tx.visit.updateMany({ where: { id, status: VisitStatus.IN_EXAM }, data: { status: VisitStatus.AWAITING_PAYMENT, endedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('Lượt khám không ở trạng thái Đang khám');
      const pendingLabs = await tx.labOrder.count({ where: { visitId: id, status: { in: [LabStatus.PENDING_PAYMENT, LabStatus.PAID] } } });
      if (pendingLabs) throw new BadRequestException('Còn chỉ định cận lâm sàng chưa có kết quả');

      let fu: Awaited<ReturnType<AppointmentService['bookTx']>> | null = null;
      if (body.followUp?.date && body.followUp?.slot) {
        fu = await this.appts.bookTx(tx, user, { patientId: v.patientId, doctorId: user.staffId!, date: body.followUp.date, slot: body.followUp.slot, reason: 'Tái khám' });
      }
      const inv = await this.billing.createFinalInvoice(tx, id);
      return { invoice: inv, followUp: fu };
    });

    if (followUp && body.followUp) {
      await this.appts.afterBooked(user, followUp.id, { patientId: v.patientId, doctorId: user.staffId!, date: body.followUp.date, slot: body.followUp.slot }, 'BOOKED', false);
    }
    await this.audit.log(user, 'FINISH', 'Visit', id, { status: v.status }, { status: VisitStatus.AWAITING_PAYMENT, invoice: invoice?.id });
    return { invoice, followUp };
  }

  /** Bệnh nhân phải ra ngoài (ví dụ chờ người nhà): đưa lượt về hàng chờ, giữ ưu tiên quay lại. */
  @Post('visits/:id/requeue')
  async requeue(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const v = await this.myVisit(user, id);
    this.requireInExam(v);
    return this.prisma.visit.update({ where: { id }, data: { status: VisitStatus.WAITING, priority: Math.min(v.priority, Priority.BACK_FROM_LAB) } });
  }

  // ---------- BS5 Nhập kết quả cận lâm sàng (bác sĩ cận lâm sàng) ----------
  private async labRooms(user: AuthUser) {
    if (user.doctorType !== 'LAB') throw new ForbiddenException('Chức năng dành cho bác sĩ cận lâm sàng');
    const sch = await this.prisma.workSchedule.findMany({ where: { staffId: user.staffId, date: dateOnly(todayStr()) } });
    if (sch.length) return [...new Set(sch.map((s) => s.roomId))];
    const me = await this.prisma.staff.findUniqueOrThrow({ where: { id: user.staffId } });
    const rooms = await this.prisma.room.findMany({ where: { specialtyId: me.specialtyId ?? -1, type: 'LAB' } });
    return rooms.map((r) => r.id);
  }

  /** Bác sĩ cận lâm sàng chỉ thấy phiếu đã thu tiền gửi đến phòng mình. */
  @Get('lab-orders')
  async labOrders(@CurrentUser() user: AuthUser, @Query('status') status: string = LabStatus.PAID) {
    const rooms = await this.labRooms(user);
    return this.prisma.labOrder.findMany({
      where: { roomId: { in: rooms }, status: status === 'DONE' ? LabStatus.DONE : LabStatus.PAID, ...(status === 'DONE' ? { resultAt: { gte: localDayStart(todayStr()) } } : {}) },
      include: { service: true, room: true, visit: { include: { patient: true, doctor: { select: { fullName: true } } } } },
      orderBy: { createdAt: 'asc' },
    });
  }

  @Post('lab-orders/:id/result')
  async labResult(
    @CurrentUser() user: AuthUser,
    @Param('id', ParseIntPipe) id: number,
    @Body() body: { resultValues?: string; conclusion: string; fileName?: string; fileBase64?: string },
  ) {
    const rooms = await this.labRooms(user);
    const order = await this.prisma.labOrder.findUnique({ where: { id }, include: { service: true, visit: { include: { patient: true } } } });
    if (!order || !rooms.includes(order.roomId!)) throw new NotFoundException('Không tìm thấy phiếu chỉ định ở phòng của bạn');
    if (order.status !== LabStatus.PAID) throw new BadRequestException('Phiếu chưa thu tiền hoặc đã có kết quả');
    if (!body.conclusion?.trim()) throw new BadRequestException('Nhập kết luận');

    let attachment: string | null = null;
    if (body.fileBase64 && body.fileName) {
      const ext = path.extname(body.fileName).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.pdf'].includes(ext)) throw new BadRequestException('Chỉ nhận ảnh PNG/JPG hoặc PDF');
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      attachment = `lab-${id}-${Date.now()}${ext}`;
      // Tệp kết quả được mã hóa khi lưu; chỉ giải mã khi người có quyền mở.
      fs.writeFileSync(path.join(UPLOAD_DIR, attachment), encryptBuffer(Buffer.from(body.fileBase64, 'base64')));
    }

    let attachmentPath: string | null = null;
    try {
      await this.prisma.$transaction(async (tx) => {
        const claimed = await tx.labOrder.updateMany({
          where: { id, status: LabStatus.PAID },
          data: { status: LabStatus.DONE, resultValues: body.resultValues || null, conclusion: body.conclusion, attachment, resultAt: new Date(), performedById: user.staffId },
        });
        if (claimed.count === 0) throw new BadRequestException('Phiếu chưa thu tiền hoặc đã có kết quả');
        if (attachment) attachmentPath = path.join(UPLOAD_DIR, attachment);
        // Đủ kết quả: lượt khám tự trở lại Chờ khám và được ưu tiên gọi trước.
        const remaining = await tx.labOrder.count({ where: { visitId: order.visitId, status: { in: [LabStatus.PENDING_PAYMENT, LabStatus.PAID] } } });
        if (!remaining) {
          await tx.visit.updateMany({
            where: { id: order.visitId, status: VisitStatus.AWAITING_RESULTS },
            data: { status: VisitStatus.WAITING, priority: Priority.BACK_FROM_LAB },
          });
        }
      });
    } catch (e) {
      if (attachment) {
        try { fs.unlinkSync(path.join(UPLOAD_DIR, attachment)); } catch {}
      }
      throw e;
    }
    void attachmentPath;
    await this.audit.log(user, 'LAB_RESULT', 'LabOrder', id, { status: LabStatus.PAID }, {
      status: LabStatus.DONE,
      service: order.service.name,
      patient: `${order.visit.patient.code} · ${order.visit.patient.fullName}`,
      conclusion: body.conclusion,
    });
    return { ok: true };
  }
}
