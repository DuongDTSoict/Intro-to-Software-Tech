import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth';
import { InvoiceStatus, LabStatus, Priority, VisitStatus } from '../common/constants';

type Tx = Prisma.TransactionClient;

export const invoiceInclude = {
  items: true,
  txns: true,
  visit: {
    include: {
      patient: true,
      doctor: { select: { fullName: true, specialty: { select: { name: true } } } },
      room: true,
      prescription: { include: { items: { include: { medicine: true } } } },
    },
  },
} satisfies Prisma.InvoiceInclude;

@Injectable()
export class BillingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** LT5 loại 1: hóa đơn cận lâm sàng, các khoản lấy từ chỉ định của bác sĩ. Giá lưu tại thời điểm lập. */
  async createLabInvoice(tx: Tx, visitId: number, orderIds: number[]) {
    const orders = await tx.labOrder.findMany({ where: { id: { in: orderIds } }, include: { service: true } });
    const items = orders.map((o) => ({ kind: 'LAB', refId: o.id, name: o.service.name, quantity: 1, unitPrice: o.service.price }));
    return tx.invoice.create({
      data: { visitId, type: 'LAB', total: items.reduce((s, i) => s + i.unitPrice, 0), items: { create: items } },
    });
  }

  /** LT5 loại 2: hóa đơn cuối lượt = tiền khám + phần thuốc bệnh nhân mua tại phòng khám. */
  async createFinalInvoice(tx: Tx, visitId: number) {
    const visit = await tx.visit.findUniqueOrThrow({
      where: { id: visitId },
      include: { doctor: true, prescription: { include: { items: { include: { medicine: true } } } } },
    });
    const exam =
      (await tx.service.findFirst({ where: { type: 'EXAM', active: true, specialtyId: visit.doctor.specialtyId } })) ??
      (await tx.service.findFirst({ where: { type: 'EXAM', active: true } }));
    const items: Prisma.InvoiceItemCreateWithoutInvoiceInput[] = [];
    if (exam) items.push({ kind: 'EXAM', refId: exam.id, name: exam.name, quantity: 1, unitPrice: exam.price });
    for (const it of visit.prescription?.items ?? []) {
      if (it.purchased && it.clinicQuantity > 0) {
        items.push({ kind: 'MEDICINE', refId: it.id, name: `${it.medicine.name} ${it.medicine.strength ?? ''}`.trim(), quantity: it.clinicQuantity, unitPrice: it.medicine.price });
      }
    }
    return tx.invoice.create({
      data: { visitId, type: 'FINAL', total: items.reduce((s, i) => s + i.quantity * i.unitPrice, 0), items: { create: items } },
    });
  }

  /** Bệnh nhân chọn mua toàn bộ, một phần hoặc không mua thuốc: tính lại hóa đơn cuối lượt khi còn chờ thu. */
  async setPurchase(user: AuthUser, invoiceId: number, purchasedItemIds: number[]) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, include: { visit: { include: { prescription: { include: { items: true } } } } } });
    if (!inv || inv.type !== 'FINAL') throw new NotFoundException('Không tìm thấy hóa đơn cuối lượt');
    if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
    return this.prisma.$transaction(async (tx) => {
      for (const it of inv.visit.prescription?.items ?? []) {
        await tx.prescriptionItem.update({ where: { id: it.id }, data: { purchased: purchasedItemIds.includes(it.id) } });
      }
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: InvoiceStatus.CANCELLED } });
      const fresh = await this.createFinalInvoice(tx, inv.visitId);
      await tx.invoice.update({ where: { id: fresh.id }, data: { discount: inv.discount } });
      await tx.invoice.delete({ where: { id: invoiceId } });
      return tx.invoice.findUniqueOrThrow({ where: { id: fresh.id }, include: invoiceInclude });
    });
  }

  async setDiscount(user: AuthUser, invoiceId: number, discount: number) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new NotFoundException();
    if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
    if (!(discount >= 0 && discount <= inv.total)) throw new BadRequestException('Giảm giá không hợp lệ');
    return this.prisma.invoice.update({ where: { id: invoiceId }, data: { discount }, include: invoiceInclude });
  }

  /** LT6: thu tiền mặt. (VNPAY sandbox sẽ gọi cùng hàm markPaid sau khi xác thực IPN.) */
  async payCash(user: AuthUser, invoiceId: number) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
    if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn không còn chờ thu');
    const result = await this.prisma.$transaction(async (tx) => {
      await tx.paymentTxn.create({
        data: { invoiceId, type: 'PAY', method: 'CASH', txnRef: `CASH-${invoiceId}-${Date.now()}`, amount: inv.total - inv.discount, status: 'SUCCESS', responseCode: '00' },
      });
      return this.markPaid(tx, invoiceId, user.staffId);
    });
    await this.audit.log(user, 'PAY', 'Invoice', invoiceId, { status: inv.status }, { status: InvoiceStatus.PAID, amount: inv.total - inv.discount });
    return result;
  }

  async markPaid(tx: Tx, invoiceId: number, staffId?: number) {
    // Chỉ chuyển khi còn PENDING: chống ghi nhận hai lần.
    const res = await tx.invoice.updateMany({
      where: { id: invoiceId, status: InvoiceStatus.PENDING },
      data: { status: InvoiceStatus.PAID, paidAt: new Date(), createdById: staffId },
    });
    if (res.count === 0) throw new BadRequestException('Hóa đơn không còn chờ thu');
    const inv = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { items: true } });

    if (inv.type === 'LAB') {
      const ids = inv.items.map((i) => i.refId!).filter(Boolean);
      await tx.labOrder.updateMany({ where: { id: { in: ids }, status: LabStatus.PENDING_PAYMENT }, data: { status: LabStatus.PAID } });
      await tx.visit.update({ where: { id: inv.visitId }, data: { status: VisitStatus.AWAITING_RESULTS } });
    } else {
      const meds = inv.items.filter((i) => i.kind === 'MEDICINE');
      const rx = await tx.prescription.findUnique({ where: { visitId: inv.visitId }, include: { items: true } });
      if (meds.length && rx) {
        // Thanh toán và kho, quy tắc 5: khi thu tiền, kho giữ chỗ số thuốc đã mua.
        for (const m of meds) {
          const item = rx.items.find((x) => x.id === m.refId)!;
          await tx.medicine.update({ where: { id: item.medicineId }, data: { reserved: { increment: m.quantity } } });
        }
        await tx.prescription.update({ where: { id: rx.id }, data: { status: 'PAID' } });
        await tx.visit.update({ where: { id: inv.visitId }, data: { status: VisitStatus.AWAITING_DISPENSE } });
      } else {
        if (rx) await tx.prescription.update({ where: { id: rx.id }, data: { status: 'NOT_PURCHASED' } });
        await this.completeVisit(tx, inv.visitId);
      }
    }
    return tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceInclude });
  }

  async completeVisit(tx: Tx, visitId: number) {
    await tx.visit.update({ where: { id: visitId }, data: { status: VisitStatus.COMPLETED } });
    // Khám và kê đơn, quy tắc 4: bệnh án khóa khi lượt khám hoàn tất.
    await tx.medicalRecord.updateMany({ where: { visitId }, data: { locked: true } });
  }

  /** Bệnh nhân không đồng ý làm cận lâm sàng: lễ tân hủy chỉ định, lượt khám trở lại Chờ khám (ưu tiên). */
  async cancelLabInvoice(user: AuthUser, invoiceId: number) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, include: { items: true } });
    if (!inv || inv.type !== 'LAB') throw new NotFoundException('Không tìm thấy hóa đơn cận lâm sàng');
    if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu; cần quản trị viên duyệt hoàn tiền');
    await this.prisma.$transaction(async (tx) => {
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: InvoiceStatus.CANCELLED } });
      await tx.labOrder.updateMany({ where: { id: { in: inv.items.map((i) => i.refId!) } }, data: { status: LabStatus.CANCELLED } });
      await tx.visit.update({ where: { id: inv.visitId }, data: { status: VisitStatus.WAITING, priority: Priority.BACK_FROM_LAB } });
    });
    await this.audit.log(user, 'CANCEL', 'Invoice', invoiceId, { status: inv.status }, { status: InvoiceStatus.CANCELLED, total: inv.total });
    return { ok: true };
  }

  /** Thanh toán và kho, quy tắc 4: hóa đơn đã thu chỉ được hoàn tiền, có quản trị viên duyệt. */
  async refund(user: AuthUser, invoiceId: number, reason: string) {
    if (!reason?.trim()) throw new BadRequestException('Nhập lý do hoàn tiền');
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, include: { items: true, visit: true } });
    if (!inv) throw new NotFoundException();
    if (inv.status !== InvoiceStatus.PAID) throw new BadRequestException('Chỉ hoàn tiền hóa đơn đã thu');

    await this.prisma.$transaction(async (tx) => {
      if (inv.type === 'LAB') {
        const ids = inv.items.map((i) => i.refId!);
        const done = await tx.labOrder.count({ where: { id: { in: ids }, status: LabStatus.DONE } });
        if (done) throw new BadRequestException('Đã có kết quả cận lâm sàng, không thể hoàn tiền');
        await tx.labOrder.updateMany({ where: { id: { in: ids } }, data: { status: LabStatus.CANCELLED } });
        if (inv.visit.status === VisitStatus.AWAITING_RESULTS) {
          await tx.visit.update({ where: { id: inv.visitId }, data: { status: VisitStatus.WAITING, priority: Priority.BACK_FROM_LAB } });
        }
      } else {
        const rx = await tx.prescription.findUnique({ where: { visitId: inv.visitId }, include: { items: true } });
        if (rx?.status === 'DISPENSED') throw new BadRequestException('Thuốc đã phát, cần nhập trả kho trước khi hoàn tiền');
        if (rx?.status === 'PAID') {
          for (const m of inv.items.filter((i) => i.kind === 'MEDICINE')) {
            const item = rx.items.find((x) => x.id === m.refId)!;
            await tx.medicine.update({ where: { id: item.medicineId }, data: { reserved: { decrement: m.quantity } } });
          }
          await tx.prescription.update({ where: { id: rx.id }, data: { status: 'NOT_PURCHASED' } });
          await this.completeVisit(tx, inv.visitId);
        }
      }
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: InvoiceStatus.REFUNDED } });
      await tx.paymentTxn.create({
        data: { invoiceId, type: 'REFUND', method: 'CASH', txnRef: `REFUND-${invoiceId}-${Date.now()}`, amount: inv.total - inv.discount, status: 'SUCCESS', responseCode: reason.slice(0, 50) },
      });
    });
    await this.audit.log(user, 'REFUND', 'Invoice', invoiceId, { status: 'PAID' }, { status: 'REFUNDED', reason });
    return { ok: true };
  }
}
