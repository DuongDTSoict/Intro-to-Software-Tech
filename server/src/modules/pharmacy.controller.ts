import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { Role, VisitStatus } from '../common/constants';
import { lockMedicines, lockRow } from '../common/db-locks';
import { dateOnly, nonNegInt, optStr, posInt, reqStr, required, todayStr } from '../common/util';
import { BillingService } from './billing.service';

const EXPIRY_WARN_DAYS = 60;

@Controller('pharmacy')
export class PharmacyController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
  ) {}

  /** DS1 Xem đơn chờ phát: đơn đã thu tiền, kèm dị ứng và chẩn đoán ghi trên đơn. */
  @Roles(Role.PHARMACIST)
  @Get('prescriptions')
  prescriptions(@Query('status') status = 'PAID') {
    return this.prisma.prescription.findMany({
      where: { status: status === 'DISPENSED' ? 'DISPENSED' : 'PAID' },
      include: {
        items: { include: { medicine: true } },
        visit: {
          select: {
            id: true,
            queueNo: true,
            patient: { select: { code: true, fullName: true, dob: true, gender: true, allergies: true } },
            doctor: { select: { fullName: true } },
            record: { select: { diagnosis: true, icd10: true } },
          },
        },
      },
      orderBy: { createdAt: status === 'DISPENSED' ? 'desc' : 'asc' },
      take: 100,
    });
  }

  /** DS2 Phát thuốc: hệ thống chọn lô hạn dùng gần nhất trước, lô hết hạn không được phát. */
  @Roles(Role.PHARMACIST)
  @Post('prescriptions/:id/dispense')
  async dispense(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    const pre = await this.prisma.prescription.findUnique({ where: { id }, select: { id: true, visitId: true } });
    if (!pre) throw new NotFoundException('Không tìm thấy đơn thuốc');
    const today = dateOnly(todayStr());

    const picked = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', pre.visitId);
      const rx = await tx.prescription.findUnique({ where: { id }, include: { items: { include: { medicine: true } } } });
      if (!rx) throw new NotFoundException('Không tìm thấy đơn thuốc');
      if (rx.status !== 'PAID') throw new BadRequestException('Đơn chưa thu tiền hoặc đã phát');

      const claimed = await tx.prescription.updateMany({ where: { id, status: 'PAID' }, data: { status: 'DISPENSED' } });
      if (claimed.count === 0) throw new BadRequestException('Đơn chưa thu tiền hoặc đã phát');

      const buyItems = rx.items.filter((i) => i.purchased && i.clinicQuantity > 0);
      await lockMedicines(tx, buyItems.map((i) => i.medicineId));

      const out: { medicine: string; lotNo: string; expiry: Date; quantity: number }[] = [];
      for (const it of buyItems) {
        let need = it.clinicQuantity;
        const lots = await tx.batch.findMany({
          where: { medicineId: it.medicineId, quantity: { gt: 0 }, expiry: { gte: today } },
          orderBy: [{ expiry: 'asc' }, { id: 'asc' }],
        });
        for (const lot of lots) {
          if (need <= 0) break;
          const take = Math.min(need, lot.quantity);
          const dec = await tx.batch.updateMany({ where: { id: lot.id, quantity: { gte: take } }, data: { quantity: { decrement: take } } });
          if (dec.count === 0) throw new BadRequestException(`Tồn kho ${it.medicine.name} vừa thay đổi, vui lòng thử lại`);
          await tx.stockTxn.create({ data: { batchId: lot.id, type: 'DISPENSE', quantity: -take, staffId: user.staffId!, refId: rx.id } });
          out.push({ medicine: it.medicine.name, lotNo: lot.lotNo, expiry: lot.expiry, quantity: take });
          need -= take;
        }
        if (need > 0) throw new BadRequestException(`Không đủ ${it.medicine.name} còn hạn trong kho (thiếu ${need} ${it.medicine.unit})`);
        const resDec = await tx.medicine.updateMany({
          where: { id: it.medicineId, reserved: { gte: it.clinicQuantity } },
          data: { reserved: { decrement: it.clinicQuantity } },
        });
        if (resDec.count === 0) throw new BadRequestException(`Số giữ chỗ của ${it.medicine.name} không khớp, vui lòng kiểm tra kho`);
      }

      const visit = await tx.visit.findUniqueOrThrow({ where: { id: rx.visitId } });
      if (visit.status === VisitStatus.AWAITING_DISPENSE) await this.billing.completeVisit(tx, rx.visitId);
      return out;
    });
    await this.audit.log(user, 'DISPENSE', 'Prescription', id, undefined, picked);
    return { ok: true, picked };
  }

  /** Tồn kho kèm cảnh báo sắp hết hàng và sắp hết hạn (DS4). Bác sĩ và quản trị viên được xem. */
  @Roles(Role.PHARMACIST, Role.ADMIN, Role.DOCTOR)
  @Get('stock')
  async stock() {
    const today = dateOnly(todayStr());
    const warnDate = new Date(today.getTime() + EXPIRY_WARN_DAYS * 86400_000);
    const meds = await this.prisma.medicine.findMany({
      include: { lots: { where: { quantity: { gt: 0 } }, orderBy: { expiry: 'asc' } } },
      orderBy: { name: 'asc' },
    });
    return meds.map((m) => {
      const usable = m.lots.filter((l) => l.expiry >= today);
      const onHand = usable.reduce((s, l) => s + l.quantity, 0);
      return {
        ...m,
        onHand,
        available: onHand - m.reserved,
        lowStock: onHand - m.reserved <= m.minStock,
        expiredLots: m.lots.filter((l) => l.expiry < today).length,
        expiringLots: usable.filter((l) => l.expiry <= warnDate).length,
      };
    });
  }

  /** DS3 Nhập kho theo lô, hạn dùng, giá nhập, nhà cung cấp. */
  @Roles(Role.PHARMACIST)
  @Post('import')
  async import(@CurrentUser() user: AuthUser, @Body() body: any) {
    const medicineId = posInt(required(body?.medicineId, 'Chọn thuốc'), 'medicineId');
    const quantity = posInt(body?.quantity, 'Số lượng');
    const importPrice = body?.importPrice === undefined || body?.importPrice === '' ? 0 : nonNegInt(body.importPrice, 'Giá nhập');
    const expiry = dateOnly(required(body?.expiry, 'Nhập hạn dùng'));
    const lotNo = reqStr(body?.lotNo, 'Nhập số lô', 100);
    const supplier = optStr(body?.supplier, 200);
    if (expiry <= dateOnly(todayStr())) throw new BadRequestException('Lô đã hết hạn, không nhập được');
    const med = await this.prisma.medicine.findUnique({ where: { id: medicineId } });
    if (!med) throw new NotFoundException('Không tìm thấy thuốc');
    const batch = await this.prisma.$transaction(async (tx) => {
      await lockMedicines(tx, [medicineId]);
      const b = await tx.batch.create({
        data: { medicineId, lotNo, expiry, importPrice, quantity, supplier },
      });
      await tx.stockTxn.create({ data: { batchId: b.id, type: 'IMPORT', quantity, staffId: user.staffId!, reason: supplier } });
      return b;
    });
    await this.audit.log(user, 'IMPORT', 'Batch', batch.id, undefined, batch);
    return batch;
  }

  /** DS4 Kiểm kê: khóa Medicine cha & kiểm số lượng cũ để tránh hồi sinh thuốc đã phát / tụt dưới reserved. */
  @Roles(Role.PHARMACIST)
  @Post('batches/:id/adjust')
  async adjust(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { quantity: number; reason: string }) {
    const reason = reqStr(body?.reason, 'Nhập lý do điều chỉnh', 500);
    const qty = nonNegInt(body?.quantity, 'Số lượng');
    const pre = await this.prisma.batch.findUnique({ where: { id }, select: { medicineId: true } });
    if (!pre) throw new NotFoundException('Không tìm thấy lô thuốc');
    const today = dateOnly(todayStr());

    const oldQty = await this.prisma.$transaction(async (tx) => {
      await lockMedicines(tx, [pre.medicineId]);
      const b = await tx.batch.findUnique({ where: { id }, include: { medicine: true } });
      if (!b) throw new NotFoundException('Không tìm thấy lô thuốc');
      if (b.expiry >= today && qty < b.quantity) {
        const lots = await tx.batch.findMany({ where: { medicineId: b.medicineId, quantity: { gt: 0 }, expiry: { gte: today } } });
        const usableAfter = lots.reduce((s, l) => s + l.quantity, 0) - b.quantity + qty;
        if (usableAfter < b.medicine.reserved) {
          throw new BadRequestException(`Không thể điều chỉnh xuống dưới số thuốc đang giữ chỗ (${b.medicine.reserved} ${b.medicine.unit})`);
        }
      }
      const updated = await tx.batch.updateMany({ where: { id, quantity: b.quantity }, data: { quantity: qty } });
      if (updated.count === 0) throw new BadRequestException('Số lượng lô vừa thay đổi, vui lòng thử lại');
      await tx.stockTxn.create({ data: { batchId: id, type: 'ADJUST', quantity: qty - b.quantity, staffId: user.staffId!, reason } });
      return b.quantity;
    });
    await this.audit.log(user, 'ADJUST', 'Batch', id, { quantity: oldQty }, { quantity: qty, reason });
    return { ok: true };
  }

  /** DS4: hủy lô (khóa Medicine cha & ghi đúng delta thực tế vào StockTxn). */
  @Roles(Role.PHARMACIST)
  @Post('batches/:id/dispose')
  async dispose(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) {
    const pre = await this.prisma.batch.findUnique({ where: { id }, select: { medicineId: true } });
    if (!pre) throw new NotFoundException('Không tìm thấy lô thuốc');
    const today = dateOnly(todayStr());

    const oldQty = await this.prisma.$transaction(async (tx) => {
      await lockMedicines(tx, [pre.medicineId]);
      const b = await tx.batch.findUnique({ where: { id }, include: { medicine: true } });
      if (!b) throw new NotFoundException('Không tìm thấy lô thuốc');
      if (b.quantity <= 0) throw new BadRequestException('Lô đã hết hàng');
      const reason = optStr(body?.reason, 500);
      if (b.expiry >= today) {
        if (!reason) throw new BadRequestException('Lô chưa hết hạn, cần ghi rõ lý do hủy');
        const lots = await tx.batch.findMany({ where: { medicineId: b.medicineId, quantity: { gt: 0 }, expiry: { gte: today } } });
        const usableAfter = lots.reduce((s, l) => s + l.quantity, 0) - b.quantity;
        if (usableAfter < b.medicine.reserved) {
          throw new BadRequestException(`Không thể hủy lô vì tồn khả dụng còn lại sẽ nhỏ hơn số đang giữ chỗ (${b.medicine.reserved} ${b.medicine.unit})`);
        }
      }
      const claimed = await tx.batch.updateMany({ where: { id, quantity: b.quantity }, data: { quantity: 0 } });
      if (claimed.count === 0) throw new BadRequestException('Số lượng lô vừa thay đổi, vui lòng thử lại');
      await tx.stockTxn.create({ data: { batchId: id, type: 'DISPOSE', quantity: -b.quantity, staffId: user.staffId!, reason: reason || 'Hủy lô hết hạn' } });
      return b.quantity;
    });
    await this.audit.log(user, 'DISPOSE', 'Batch', id, { quantity: oldQty }, { quantity: 0 });
    return { ok: true };
  }

  @Roles(Role.PHARMACIST, Role.ADMIN)
  @Get('txns')
  txns() {
    return this.prisma.stockTxn.findMany({
      include: { batch: { include: { medicine: true } }, staff: { select: { fullName: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
  }
}
