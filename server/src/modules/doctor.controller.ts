import { BadRequestException, Body, Controller, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Post, Put, Query } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { CHRONIC_ICD_PREFIXES, DEFERRED_OFFSET, isDeferred, LabStatus, Priority, Role, Rules, VisitStatus } from '../common/constants';
import { lockRow } from '../common/db-locks';
import { dateOnly, localDayStart, nonNegInt, optStr, posInt, reqArr, reqStr, rxQuantity, rxUsage, safeJsonParse, todayStr } from '../common/util';
import { QueueService } from './queue.service';
import { BillingService } from './billing.service';
import { AppointmentService } from './appointment.service';
import { historyQuery } from './patient.controller';
import { encryptBuffer } from '../common/crypto';

export const UPLOAD_DIR = path.resolve(__dirname, '..', '..', 'uploads');
const ICD10_RE = /^[A-Z]\d{2}(\.[A-Z0-9]{1,4})?$/;

export function isChronicIcd(icd10?: string | null): boolean {
  if (!icd10) return false;
  const code = icd10.toUpperCase().trim();
  return ICD10_RE.test(code) && CHRONIC_ICD_PREFIXES.some((p) => code.startsWith(p));
}

export function ingredientTokens(raw?: string | null): string[] {
  if (!raw) return [];
  return raw
    .toLowerCase()
    .split(/[+,/;|()]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 2);
}

/**
 * Nhóm thuốc dị ứng chéo: hồ sơ thường ghi tên nhóm ("Penicillin") hoặc tên biệt dược ("Augmentin", "Panadol"),
 * không ghi từng hoạt chất, so chuỗi sẽ bỏ sót. Danh sách rút gọn; `allergy` khớp nội dung dị ứng, `drug` khớp hoạt chất.
 */
const ALLERGY_GROUPS = [
  { name: 'Penicillin', allergy: /penicill?in|[a-z]+cill?in\b|beta-?lactam|augmentin|klamentin|amoclav|curam|clamoxyl|unasyn/, drug: /cill?in\b/ },
  { name: 'Cephalosporin', allergy: /cephalosporin|\bcef[a-z]+|\bceph[a-z]+|zinnat|haginat/, drug: /\bcef[a-z]+|\bceph[a-z]+/ },
  { name: 'Macrolid', allergy: /macrolid|[a-z]+thromycin|zithromax|klacid|rovamycin|spiramycin/, drug: /thromycin|spiramycin/ },
  { name: 'Aspirin/NSAID', allergy: /aspirin|aspegic|acetylsalicylic|nsaid|ibuprofen|diclofenac|naproxen|ketoprofen|meloxicam|advil|nurofen|gofen|voltaren|cataflam|mobic/, drug: /aspirin|acetylsalicylic|ibuprofen|diclofenac|naproxen|ketoprofen|meloxicam|piroxicam|ketorolac/ },
  { name: 'Paracetamol', allergy: /paracetamol|acetaminophen|panadol|hapacol|efferalgan|tylenol|tiffy|decolgen/, drug: /paracetamol|acetaminophen/ },
  { name: 'Sulfamid', allergy: /sulfamid|sulfonamid|sulfa\b|sulfamethoxazol|bactrim|biseptol|cotrimoxazol/, drug: /sulfamethoxazol|sulfadiazin|sulfasalazin/ },
];

export function allergyGroup(allergies?: string | null, activeIngredient?: string | null): string | null {
  const a = (allergies ?? '').toLowerCase();
  const d = (activeIngredient ?? '').toLowerCase();
  return ALLERGY_GROUPS.find((g) => g.allergy.test(a) && g.drug.test(d))?.name ?? null;
}

/** Hai nhóm beta-lactam có thể dị ứng chéo: dị ứng nhóm này thì cảnh báo cả khi kê nhóm kia. */
const CROSS_REACTIVE = ['Penicillin', 'Cephalosporin'];

/** Nhóm của thuốc đang kê nếu có thể dị ứng chéo với nhóm bệnh nhân đã dị ứng; null khi không liên quan. */
export function crossAllergyGroup(allergies?: string | null, activeIngredient?: string | null): string | null {
  const a = (allergies ?? '').toLowerCase();
  const d = (activeIngredient ?? '').toLowerCase();
  const beta = ALLERGY_GROUPS.filter((g) => CROSS_REACTIVE.includes(g.name));
  const drug = beta.find((g) => g.drug.test(d));
  return drug && beta.some((g) => g !== drug && g.allergy.test(a)) ? drug.name : null;
}

/** Lượt đã chốt đơn: thuốc coi như bệnh nhân đang dùng, kể cả khi chưa thu tiền/chưa phát (có thể mua ngoài). */
const PRESCRIBED_STATUSES: string[] = [VisitStatus.AWAITING_PAYMENT, VisitStatus.AWAITING_DISPENSE, VisitStatus.COMPLETED];

function validLabMagicBytes(ext: string, buf: Buffer): boolean {
  if (ext === '.pdf') return buf.length >= 5 && buf.subarray(0, 5).toString('ascii') === '%PDF-';
  if (ext === '.png') return buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (ext === '.jpg' || ext === '.jpeg') return buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return false;
}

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
        where: {
          doctorId,
          OR: [
            { date: dateOnly(date), status: { not: VisitStatus.WAITING } },
            // Ca quên kết thúc từ hôm trước vẫn chặn gọi bệnh nhân mới, nên phải hiện ra để bác sĩ mở và đóng lại.
            ...(date === todayStr() ? [{ date: { lt: dateOnly(date) }, status: VisitStatus.IN_EXAM }] : []),
          ],
        },
        include: { patient: true, room: true },
        orderBy: { arrivedAt: 'asc' },
      }),
    ]);
    return { waiting, others };
  }

  @Post('visits/:id/call')
  async call(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.myVisit(user, id);
    return this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Staff', user.staffId!);
      await lockRow(tx, 'Visit', id);
      const cur = await tx.visit.findUnique({ where: { id } });
      if (!cur || cur.doctorId !== user.staffId) throw new NotFoundException('Không tìm thấy lượt khám');
      if (cur.status !== VisitStatus.WAITING) throw new BadRequestException('Bệnh nhân không ở trạng thái chờ khám');
      const busy = await tx.visit.findFirst({ where: { doctorId: user.staffId, status: VisitStatus.IN_EXAM, id: { not: id } } });
      if (busy) throw new BadRequestException('Bác sĩ đang khám một bệnh nhân khác. Hãy kết thúc hoặc chuyển trạng thái lượt đó trước.');
      return tx.visit.update({
        where: { id },
        data: {
          status: VisitStatus.IN_EXAM,
          startedAt: cur.startedAt ?? new Date(),
          ...(isDeferred(cur.priority) ? { priority: cur.priority - DEFERRED_OFFSET } : {}),
        },
      });
    });
  }

  @Post('call-next')
  async callNext(@CurrentUser() user: AuthUser) {
    const waiting = await this.queue.waitingFor(user.staffId!);
    // Người đang tạm hoãn chưa quay lại: chỉ gọi đích danh bằng "Gọi vào", không gọi tự động.
    const next = waiting.find((w) => !isDeferred(w.priority));
    if (!next) {
      throw new BadRequestException(waiting.length ? 'Chỉ còn bệnh nhân đang tạm hoãn. Khi họ quay lại, bấm "Gọi vào" ở dòng của họ.' : 'Không còn bệnh nhân chờ');
    }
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
    const past = (await historyQuery(this.prisma, visit.patientId)).filter((h) => h.id !== id);
    const history = past.filter((h) => h.status === VisitStatus.COMPLETED);
    const now = Date.now();
    const currentMeds = past.filter((h) => PRESCRIBED_STATUSES.includes(h.status)).flatMap((h) =>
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
    const pulse = body?.pulse === '' || body?.pulse == null ? null : nonNegInt(body.pulse, 'Mạch');
    if (pulse !== null && (pulse < 20 || pulse > 250)) throw new BadRequestException('Mạch phải từ 20 đến 250 lần/phút');
    const temperature = body?.temperature === '' || body?.temperature == null ? null : Number(body.temperature);
    if (temperature !== null && (!Number.isFinite(temperature) || temperature < 30 || temperature > 45)) throw new BadRequestException('Nhiệt độ không hợp lệ (30–45°C)');
    const weight = body?.weight === '' || body?.weight == null ? null : Number(body.weight);
    if (weight !== null && (!Number.isFinite(weight) || weight <= 0 || weight > 500)) throw new BadRequestException('Cân nặng không hợp lệ');
    const icd10Raw = optStr(body?.icd10, 20);
    const icd10 = icd10Raw ? icd10Raw.toUpperCase() : null;
    if (icd10 && !ICD10_RE.test(icd10)) throw new BadRequestException('Mã ICD-10 không đúng định dạng (ví dụ: J32.9)');

    const data = {
      pulse,
      temperature,
      bloodPressure: optStr(body?.bloodPressure, 30),
      weight,
      symptoms: optStr(body?.symptoms, 2000),
      icd10,
      diagnosis: optStr(body?.diagnosis, 1000),
      advice: optStr(body?.advice, 2000),
    };

    const rec = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', id);
      const cur = await tx.visit.findUnique({ where: { id }, include: { record: true, prescription: { include: { items: true } } } });
      if (!cur || cur.doctorId !== user.staffId) throw new NotFoundException('Không tìm thấy lượt khám');
      if (cur.record?.locked) throw new BadRequestException('Bệnh án đã khóa, chỉ được thêm bản bổ sung');
      this.requireInExam(cur);
      if (cur.prescription && !isChronicIcd(icd10) && cur.prescription.items.some((it) => it.days > Rules.MAX_RX_DAYS)) {
        throw new BadRequestException('Đơn nháp hiện có thuốc quá 30 ngày — hãy chỉnh đơn thuốc trước khi đổi khỏi mã ICD-10 mạn tính');
      }
      return tx.medicalRecord.upsert({ where: { visitId: id }, create: { ...data, visitId: id }, update: data });
    });

    await this.audit.log(user, 'UPDATE', 'MedicalRecord', id, v.record ?? undefined, rec);
    return rec;
  }

  /** Bổ sung sau khi khóa: bản ghi đính kèm có tên người sửa và lý do (khóa Visit chống mất dữ liệu khi gửi đồng thời). */
  @Post('visits/:id/addendum')
  async addendum(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason: string; text: string }) {
    await this.myVisit(user, id);
    const reason = reqStr(body?.reason, 'Nhập lý do bổ sung', 500);
    const text = reqStr(body?.text, 'Nhập nội dung bổ sung', 4000);
    const rec = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', id);
      const cur = await tx.medicalRecord.findUnique({ where: { visitId: id } });
      if (!cur?.locked) throw new BadRequestException('Bệnh án chưa khóa, hãy sửa trực tiếp');
      const list = safeJsonParse<any[]>(cur.addenda, []);
      const safeList = Array.isArray(list) ? list : [];
      safeList.push({ at: new Date(), by: user.name, reason, text });
      return tx.medicalRecord.update({ where: { visitId: id }, data: { addenda: JSON.stringify(safeList) } });
    });
    await this.audit.log(user, 'ADDENDUM', 'MedicalRecord', id, undefined, { reason, text });
    return rec;
  }

  // ---------- BS4 Chỉ định cận lâm sàng ----------
  @Post('visits/:id/lab-orders')
  async orderLabs(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { serviceIds: number[] }) {
    const v = await this.myVisit(user, id);
    const rawIds = reqArr(body?.serviceIds, 'Chọn ít nhất một dịch vụ');
    const ids = [...new Set(rawIds.map((x) => posInt(x, 'Dịch vụ')))];
    if (!ids.length) throw new BadRequestException('Chọn ít nhất một dịch vụ');
    const services = await this.prisma.service.findMany({
      where: { id: { in: ids }, active: true, type: { in: ['LAB', 'IMAGING'] } },
      include: { room: true },
    });
    if (services.length !== ids.length) throw new BadRequestException('Có dịch vụ không hợp lệ hoặc đã ngừng');
    for (const s of services) {
      if (!s.roomId || !s.room || s.room.status !== 'ACTIVE' || s.room.type !== 'LAB') {
        throw new BadRequestException(`Dịch vụ "${s.name}" chưa được gán phòng cận lâm sàng đang hoạt động`);
      }
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', id);
      const claimed = await tx.visit.updateMany({ where: { id, doctorId: user.staffId, status: VisitStatus.IN_EXAM }, data: { status: VisitStatus.AWAITING_LAB_PAYMENT } });
      if (claimed.count === 0) throw new BadRequestException('Lượt khám không ở trạng thái Đang khám');
      const orders: { id: number }[] = [];
      for (const s of services) orders.push(await tx.labOrder.create({ data: { visitId: id, serviceId: s.id, roomId: s.roomId } }));
      const invoice = await this.billing.createLabInvoice(tx, id, orders.map((o) => o.id));
      return { orders, invoice };
    });
    await this.audit.log(user, 'ORDER_LAB', 'Visit', id, undefined, { patient: `${v.patient.code} · ${v.patient.fullName}`, service: services.map((s) => s.name).join(', '), invoice: result.invoice?.id });
    return result;
  }

  // ---------- BS6 Kê đơn thuốc ----------
  @Put('visits/:id/prescription')
  async prescribe(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { note?: string; items: RxItemInput[] }) {
    const v = await this.myVisit(user, id);
    this.requireInExam(v);
    const items = reqArr<RxItemInput>(body?.items ?? [], 'Danh sách thuốc không hợp lệ');
    const medIds = items.map((i, idx) => posInt(i?.medicineId, `Dòng ${idx + 1} thuốc`));
    const note = optStr(body?.note, 1000);

    const [meds, history, catalog] = await Promise.all([
      this.prisma.medicine.findMany({
        where: { id: { in: medIds } },
        include: { lots: { where: { quantity: { gt: 0 }, expiry: { gte: dateOnly(todayStr()) } } } },
      }),
      historyQuery(this.prisma, v.patientId),
      this.prisma.medicine.findMany({ select: { name: true, activeIngredient: true } }),
    ]);

    const now = Date.now();
    const activePriorTokens = new Map<string, string>();
    for (const h of history) {
      if (h.id === id || !PRESCRIBED_STATUSES.includes(h.status)) continue;
      for (const it of h.prescription?.items ?? []) {
        if (h.prescription!.createdAt.getTime() + it.days * 86400_000 > now) {
          for (const tok of ingredientTokens(it.medicine.activeIngredient)) {
            if (!activePriorTokens.has(tok)) activePriorTokens.set(tok, it.medicine.name);
          }
        }
      }
    }

    const chronic = isChronicIcd(v.record?.icd10);
    const maxDays = chronic ? Rules.MAX_RX_DAYS_CHRONIC : Rules.MAX_RX_DAYS;
    const allergyRaw = (v.patient.allergies ?? '').toLowerCase();
    // Hồ sơ ghi tên thương mại có trong danh mục ("Hapacol"): tính cả hoạt chất của thuốc đó.
    const allergyTokens = [...ingredientTokens(v.patient.allergies), ...catalog.filter((m) => allergyRaw.includes(m.name.toLowerCase())).flatMap((m) => ingredientTokens(m.activeIngredient))];
    const warnings: { index: number; message: string }[] = [];
    const seenToken = new Map<string, number>();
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

      // Tách token hoạt chất thuốc phối hợp (+ / , ;) để bắt dị ứng & trùng hoạt chất với dòng khác / thuốc đang dùng.
      const medTokens = ingredientTokens(med.activeIngredient);
      const msgs: string[] = [];
      const dupLine = medTokens.find((t) => seenToken.has(t));
      if (dupLine) msgs.push(`trùng hoạt chất ${dupLine} với dòng ${seenToken.get(dupLine)! + 1}`);
      for (const t of medTokens) if (!seenToken.has(t)) seenToken.set(t, index);

      const dupPrior = medTokens.find((t) => activePriorTokens.has(t));
      if (dupPrior) msgs.push(`trùng hoạt chất ${dupPrior} với thuốc đang dùng (${activePriorTokens.get(dupPrior)})`);

      const medNameLower = med.name.toLowerCase();
      const hitAllergy =
        allergyRaw &&
        (allergyTokens.some((at) => medTokens.some((mt) => mt.includes(at) || at.includes(mt)) || medNameLower.includes(at)) ||
          medTokens.some((mt) => allergyRaw.includes(mt)) ||
          allergyRaw.includes(medNameLower));
      const group = allergyGroup(v.patient.allergies, med.activeIngredient);
      const cross = crossAllergyGroup(v.patient.allergies, med.activeIngredient);
      if (hitAllergy) msgs.push(`bệnh nhân dị ứng ${med.activeIngredient}`);
      else if (group) msgs.push(`bệnh nhân dị ứng ${v.patient.allergies}, ${med.activeIngredient} cùng nhóm ${group}`);
      else if (cross) msgs.push(`bệnh nhân dị ứng ${v.patient.allergies}, ${med.activeIngredient} thuộc nhóm ${cross} có thể dị ứng chéo`);

      if (msgs.length) warnings.push({ index, message: `Dòng ${index + 1}: ${msgs.join('; ')}` });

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
        unitPrice: med.price,
        usage: rxUsage(optStr(it.usage, 500), dose, times, med.doseUnit || med.unit),
        overrideReason: msgs.length ? optStr(it.overrideReason, 500) : null,
      };
    });

    const missing = warnings.filter((w) => !rows[w.index].overrideReason);
    if (missing.length) {
      throw new BadRequestException({ message: 'Cần ghi lý do để kê tiếp thuốc có cảnh báo', warnings: missing });
    }

    const rx = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', id);
      const freshVisit = await tx.visit.findUnique({ where: { id }, include: { record: true, prescription: true } });
      if (!freshVisit || freshVisit.doctorId !== user.staffId) throw new NotFoundException('Không tìm thấy lượt khám');
      this.requireInExam(freshVisit);
      if (freshVisit.prescription && freshVisit.prescription.status !== 'DRAFT') {
        throw new BadRequestException('Đơn thuốc đã được thanh toán hoặc phát, không thể chỉnh sửa');
      }
      const freshMaxDays = isChronicIcd(freshVisit.record?.icd10) ? Rules.MAX_RX_DAYS_CHRONIC : Rules.MAX_RX_DAYS;
      if (rows.some((r) => r.days > freshMaxDays)) {
        throw new BadRequestException(`Số ngày kê vượt giới hạn ${freshMaxDays} ngày theo mã ICD-10 hiện tại`);
      }
      if (freshVisit.prescription) await tx.prescription.delete({ where: { id: freshVisit.prescription.id } });
      if (!rows.length) return null;
      return tx.prescription.create({
        data: { visitId: id, note, items: { create: rows } },
        include: { items: { include: { medicine: true } } },
      });
    });

    // Ghi theo mã đơn (như lúc phát thuốc) để tra được cùng một đơn; xóa đơn thì không còn mã, ghi theo lượt khám.
    await this.audit.log(user, 'PRESCRIBE', rx ? 'Prescription' : 'Visit', rx?.id ?? id, undefined, {
      patient: `${v.patient.code} · ${v.patient.fullName}`,
      visit: id,
      items: rows.map((r) => {
        const m = meds.find((x) => x.id === r.medicineId)!;
        return `${m.name}: ${rxUsage(null, r.dosePerTime, r.timesPerDay, m.doseUnit || m.unit)}, ${r.days} ngày, tổng ${r.quantity} ${m.unit}${r.overrideReason ? ` (kê dù có cảnh báo: ${r.overrideReason})` : ''}`;
      }),
    });
    return { prescription: rx, warnings };
  }

  // ---------- Kết thúc khám + BS7 Hẹn tái khám ----------
  @Post('visits/:id/finish')
  async finish(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { followUp?: { date: string; slot: string } }) {
    const v = await this.myVisit(user, id);
    this.requireInExam(v);

    const { invoice, followUp } = await this.prisma.$transaction(async (tx) => {
      // Tuân thủ thứ tự khóa toàn cục: Patient -> Visit -> Invoice.
      if (body?.followUp?.date && body?.followUp?.slot) await lockRow(tx, 'Patient', v.patientId);
      await lockRow(tx, 'Visit', id);

      const freshVisit = await tx.visit.findUnique({
        where: { id },
        include: { record: true, prescription: { include: { items: true } } },
      });
      if (!freshVisit || freshVisit.doctorId !== user.staffId) throw new NotFoundException('Không tìm thấy lượt khám');
      this.requireInExam(freshVisit);
      if (!freshVisit.record?.diagnosis?.trim()) throw new BadRequestException('Cần ghi chẩn đoán trước khi kết thúc khám');

      const maxDays = isChronicIcd(freshVisit.record?.icd10) ? Rules.MAX_RX_DAYS_CHRONIC : Rules.MAX_RX_DAYS;
      if (freshVisit.prescription?.items.some((it) => it.days > maxDays)) {
        throw new BadRequestException(`Đơn thuốc có dòng vượt quá ${maxDays} ngày so với mã ICD-10 hiện tại`);
      }

      const pendingLabs = await tx.labOrder.count({ where: { visitId: id, status: { in: [LabStatus.PENDING_PAYMENT, LabStatus.PAID] } } });
      if (pendingLabs) throw new BadRequestException('Còn chỉ định cận lâm sàng chưa có kết quả');

      const claimed = await tx.visit.updateMany({ where: { id, doctorId: user.staffId, status: VisitStatus.IN_EXAM }, data: { status: VisitStatus.AWAITING_PAYMENT, endedAt: new Date() } });
      if (claimed.count === 0) throw new BadRequestException('Lượt khám không ở trạng thái Đang khám');

      let fu: Awaited<ReturnType<AppointmentService['bookTx']>> | null = null;
      if (body?.followUp?.date && body?.followUp?.slot) {
        fu = await this.appts.bookTx(tx, user, { patientId: freshVisit.patientId, doctorId: user.staffId!, date: body.followUp.date, slot: body.followUp.slot, reason: 'Tái khám' });
      }
      const inv = await this.billing.createFinalInvoice(tx, id);
      return { invoice: inv, followUp: fu };
    });

    if (followUp && body?.followUp) {
      await this.appts.afterBooked(user, followUp.id, { patientId: v.patientId, doctorId: user.staffId!, date: body.followUp.date, slot: body.followUp.slot }, 'BOOKED', false);
    }
    await this.audit.log(user, 'FINISH', 'Visit', id, { status: v.status }, { status: VisitStatus.AWAITING_PAYMENT, invoice: invoice?.id });
    return { invoice, followUp };
  }

  /** Bệnh nhân phải ra ngoài (ví dụ chờ người nhà): đưa lượt về cuối hàng chờ, "gọi tiếp theo" bỏ qua cho tới khi được gọi đích danh. */
  @Post('visits/:id/requeue')
  async requeue(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    await this.myVisit(user, id);
    return this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', id);
      const cur = await tx.visit.findUnique({ where: { id } });
      if (!cur || cur.doctorId !== user.staffId) throw new NotFoundException('Không tìm thấy lượt khám');
      this.requireInExam(cur);
      return tx.visit.update({
        where: { id },
        data: { status: VisitStatus.WAITING, priority: isDeferred(cur.priority) ? cur.priority : cur.priority + DEFERRED_OFFSET },
      });
    });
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
    const conclusion = reqStr(body?.conclusion, 'Nhập kết luận', 2000);
    const resultValues = optStr(body?.resultValues, 20000);

    let attachment: string | null = null;
    if (body?.fileBase64 !== undefined && body?.fileBase64 !== null && body?.fileBase64 !== '') {
      if (typeof body.fileBase64 !== 'string' || typeof body.fileName !== 'string') {
        throw new BadRequestException('Thông tin tệp đính kèm không hợp lệ');
      }
      const ext = path.extname(body.fileName).toLowerCase();
      if (!['.png', '.jpg', '.jpeg', '.pdf'].includes(ext)) throw new BadRequestException('Chỉ nhận ảnh PNG/JPG hoặc PDF');
      const rawBuf = Buffer.from(body.fileBase64, 'base64');
      if (!rawBuf.length || rawBuf.length > 10 * 1024 * 1024) throw new BadRequestException('Tệp đính kèm phải từ 1 byte đến 10 MB');
      if (!validLabMagicBytes(ext, rawBuf)) {
        throw new BadRequestException('Nội dung tệp không khớp với định dạng PNG/JPG/PDF');
      }
      fs.mkdirSync(UPLOAD_DIR, { recursive: true });
      attachment = `lab-${id}-${Date.now()}${ext}`;
      fs.writeFileSync(path.join(UPLOAD_DIR, attachment), encryptBuffer(rawBuf));
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        // Khóa Visit trước khi cập nhật LabOrder -> triệt tiêu deadlock P2034 khi 2 phiếu CLS trả cùng lúc.
        await lockRow(tx, 'Visit', order.visitId);
        const claimed = await tx.labOrder.updateMany({
          where: { id, status: LabStatus.PAID },
          data: { status: LabStatus.DONE, resultValues, conclusion, attachment, resultAt: new Date(), performedById: user.staffId },
        });
        if (claimed.count === 0) throw new BadRequestException('Phiếu chưa thu tiền hoặc đã có kết quả');
        const remaining = await tx.labOrder.count({ where: { visitId: order.visitId, status: { in: [LabStatus.PENDING_PAYMENT, LabStatus.PAID] } } });
        if (!remaining) {
          const freshVisit = await tx.visit.findUnique({ where: { id: order.visitId }, select: { status: true, priority: true } });
          if (freshVisit && freshVisit.status === VisitStatus.AWAITING_RESULTS) {
            await tx.visit.update({
              where: { id: order.visitId },
              data: { status: VisitStatus.WAITING, priority: Math.min(freshVisit.priority, Priority.BACK_FROM_LAB) },
            });
          }
        }
      });
    } catch (e) {
      if (attachment) {
        try { fs.unlinkSync(path.join(UPLOAD_DIR, attachment)); } catch {}
      }
      throw e;
    }
    await this.audit.log(user, 'LAB_RESULT', 'LabOrder', id, { status: LabStatus.PAID }, {
      status: LabStatus.DONE,
      service: order.service.name,
      patient: `${order.visit.patient.code} · ${order.visit.patient.fullName}`,
      conclusion,
    });
    return { ok: true };
  }
}
