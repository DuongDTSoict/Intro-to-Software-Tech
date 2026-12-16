import { BadRequestException, Body, Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Query } from '@nestjs/common';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Roles } from '../common/auth';
import { Role, VisitStatus } from '../common/constants';
import { dateOnly, required, todayStr } from '../common/util';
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
    const rx = await this.prisma.prescription.findUnique({ where: { id }, include: { items: { include: { medicine: true } } } });
    if (!rx) throw new NotFoundException();
    if (rx.status !== 'PAID') throw new BadRequestException('Đơn chưa thu tiền hoặc đã phát');
    const today = dateOnly(todayStr());

    const picked = await this.prisma.$transaction(async (tx) => {
      const out: { medicine: string; lotNo: string; expiry: Date; quantity: number }[] = [];
      for (const it of rx.items.filter((i) => i.purchased && i.clinicQuantity > 0)) {
        let need = it.clinicQuantity;
        const lots = await tx.batch.findMany({
          where: { medicineId: it.medicineId, quantity: { gt: 0 }, expiry: { gte: today } },
          orderBy: [{ expiry: 'asc' }, { id: 'asc' }],
        });
        for (const lot of lots) {
          if (need <= 0) break;
          const take = Math.min(need, lot.quantity);
          await tx.batch.update({ where: { id: lot.id }, data: { quantity: { decrement: take } } });
          await tx.stockTxn.create({ data: { batchId: lot.id, type: 'DISPENSE', quantity: -take, staffId: user.staffId!, refId: rx.id } });
          out.push({ medicine: it.medicine.name, lotNo: lot.lotNo, expiry: lot.expiry, quantity: take });
          need -= take;
        }
        if (need > 0) throw new BadRequestException(`Không đủ ${it.medicine.name} còn hạn trong kho (thiếu ${need} ${it.medicine.unit})`);
        await tx.medicine.update({ where: { id: it.medicineId }, data: { reserved: { decrement: it.clinicQuantity } } });
      }
      await tx.prescription.update({ where: { id }, data: { status: 'DISPENSED' } });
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
    const medicineId = Number(required(body.medicineId, 'Chọn thuốc'));
    const quantity = Number(body.quantity);
    if (!(quantity > 0)) throw new BadRequestException('Số lượng phải lớn hơn 0');
    const expiry = dateOnly(required(body.expiry, 'Nhập hạn dùng'));
    if (expiry <= dateOnly(todayStr())) throw new BadRequestException('Lô đã hết hạn, không nhập được');
    const batch = await this.prisma.$transaction(async (tx) => {
      const b = await tx.batch.create({
        data: { medicineId, lotNo: required(body.lotNo, 'Nhập số lô'), expiry, importPrice: Number(body.importPrice) || 0, quantity, supplier: body.supplier || null },
      });
      await tx.stockTxn.create({ data: { batchId: b.id, type: 'IMPORT', quantity, staffId: user.staffId!, reason: body.supplier || null } });
      return b;
    });
    await this.audit.log(user, 'IMPORT', 'Batch', batch.id, undefined, batch);
    return batch;
  }

  /** DS4 Kiểm kê: điều chỉnh tồn kèm lý do. */
  @Roles(Role.PHARMACIST)
  @Post('batches/:id/adjust')
  async adjust(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { quantity: number; reason: string }) {
    const reason = required(body.reason, 'Nhập lý do điều chỉnh');
    const qty = Number(body.quantity);
    if (!(qty >= 0)) throw new BadRequestException('Số lượng không hợp lệ');
    const b = await this.prisma.batch.findUniqueOrThrow({ where: { id } });
    await this.prisma.$transaction([
      this.prisma.batch.update({ where: { id }, data: { quantity: qty } }),
      this.prisma.stockTxn.create({ data: { batchId: id, type: 'ADJUST', quantity: qty - b.quantity, staffId: user.staffId!, reason } }),
    ]);
    await this.audit.log(user, 'ADJUST', 'Batch', id, { quantity: b.quantity }, { quantity: qty, reason });
    return { ok: true };
  }

  /** DS4: hủy lô hết hạn. */
  @Roles(Role.PHARMACIST)
  @Post('batches/:id/dispose')
  async dispose(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() body: { reason?: string }) {
    const b = await this.prisma.batch.findUniqueOrThrow({ where: { id } });
    if (b.quantity <= 0) throw new BadRequestException('Lô đã hết hàng');
    await this.prisma.$transaction([
      this.prisma.batch.update({ where: { id }, data: { quantity: 0 } }),
      this.prisma.stockTxn.create({ data: { batchId: id, type: 'DISPOSE', quantity: -b.quantity, staffId: user.staffId!, reason: body.reason || 'Hủy lô hết hạn' } }),
    ]);
    await this.audit.log(user, 'DISPOSE', 'Batch', id, { quantity: b.quantity }, { quantity: 0 });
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
