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

  /** Tính lại các dòng và tổng tiền của hóa đơn cuối lượt = tiền khám + thuốc mua tại phòng khám. */
  private async buildFinalInvoiceItems(tx: Tx, visitId: number) {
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
    const total = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    return { items, total };
  }

  /** LT5 loại 2: hóa đơn cuối lượt = tiền khám + phần thuốc bệnh nhân mua tại phòng khám. */
  async createFinalInvoice(tx: Tx, visitId: number) {
    const { items, total } = await this.buildFinalInvoiceItems(tx, visitId);
    return tx.invoice.create({
      data: { visitId, type: 'FINAL', total, items: { create: items } },
    });
  }

  /** Bệnh nhân chọn mua toàn bộ, một phần hoặc không mua thuốc: cập nhật hóa đơn cuối lượt tại chỗ (giữ nguyên mã HĐ & lịch sử PaymentTxn). */
  async setPurchase(user: AuthUser, invoiceId: number, purchasedItemIds: number[]) {
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, include: { visit: { include: { prescription: { include: { items: true } } } } } });
    if (!inv || inv.type !== 'FINAL') throw new NotFoundException('Không tìm thấy hóa đơn cuối lượt');
    if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
    const updated = await this.prisma.$transaction(async (tx) => {
      const current = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!current || current.status !== InvoiceStatus.PENDING || current.type !== 'FINAL') {
        throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
      }
      for (const it of inv.visit.prescription?.items ?? []) {
        await tx.prescriptionItem.update({
          where: { id: it.id },
          data: { purchased: it.clinicQuantity > 0 && purchasedItemIds.includes(it.id) },
        });
      }
      const { items, total } = await this.buildFinalInvoiceItems(tx, inv.visitId);
      const discount = Math.min(current.discount, total);
      const guard = await tx.invoice.updateMany({
        where: { id: invoiceId, status: InvoiceStatus.PENDING, type: 'FINAL' },
        data: { total, discount },
      });
      if (guard.count === 0) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
      await tx.invoiceItem.deleteMany({ where: { invoiceId } });
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      return tx.invoice.update({
        where: { id: invoiceId },
        data: { items: { create: items } },
        include: invoiceInclude,
      });
    });
    await this.audit.log(
      user,
      'UPDATE_PURCHASE',
      'Invoice',
      invoiceId,
      { total: inv.total, discount: inv.discount },
      { total: updated.total, discount: updated.discount, itemIds: purchasedItemIds },
    );
    return updated;
  }

  async setDiscount(user: AuthUser, invoiceId: number, discount: number) {
    if (!Number.isInteger(discount) || discount < 0) throw new BadRequestException('Giảm giá không hợp lệ');
    return this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw new NotFoundException();
      if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
      if (discount > inv.total) throw new BadRequestException('Giảm giá không hợp lệ');
      const guard = await tx.invoice.updateMany({ where: { id: invoiceId, status: InvoiceStatus.PENDING }, data: { discount } });
      if (guard.count === 0) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      return tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceInclude });
    });
  }

  /** LT6: thu tiền mặt. (VNPAY sandbox sẽ gọi cùng hàm markPaid sau khi xác thực IPN.) */
  async payCash(user: AuthUser, invoiceId: number) {
    const { result, beforeStatus, amount } = await this.prisma.$transaction(async (tx) => {
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
      if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn không còn chờ thu');
      const net = inv.total - inv.discount;
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      await tx.paymentTxn.create({
        data: { invoiceId, type: 'PAY', method: 'CASH', txnRef: `CASH-${invoiceId}-${Date.now()}`, amount: net, status: 'SUCCESS', responseCode: '00' },
      });
      const paid = await this.markPaid(tx, invoiceId, user.staffId);
      return { result: paid, beforeStatus: inv.status, amount: net };
    });
    await this.audit.log(user, 'PAY', 'Invoice', invoiceId, { status: beforeStatus }, { status: InvoiceStatus.PAID, amount });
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
      const claimed = await tx.invoice.updateMany({ where: { id: invoiceId, status: InvoiceStatus.PENDING, type: 'LAB' }, data: { status: InvoiceStatus.CANCELLED } });
      if (claimed.count === 0) throw new BadRequestException('Hóa đơn đã thu; cần quản trị viên duyệt hoàn tiền');
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      await tx.labOrder.updateMany({ where: { id: { in: inv.items.map((i) => i.refId!).filter(Boolean) } }, data: { status: LabStatus.CANCELLED } });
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
      // Chiếm quyền hoàn tiền nguyên tử: chống hoàn tiền 2 lần.
      const claimed = await tx.invoice.updateMany({ where: { id: invoiceId, status: InvoiceStatus.PAID }, data: { status: InvoiceStatus.REFUNDED } });
      if (claimed.count === 0) throw new BadRequestException('Chỉ hoàn tiền hóa đơn đã thu');

      if (inv.type === 'LAB') {
        const ids = inv.items.map((i) => i.refId!).filter(Boolean);
        const done = await tx.labOrder.count({ where: { id: { in: ids }, status: LabStatus.DONE } });
        if (done) throw new BadRequestException('Đã có kết quả cận lâm sàng, không thể hoàn tiền');
        const cancelled = await tx.labOrder.updateMany({ where: { id: { in: ids }, status: LabStatus.PAID }, data: { status: LabStatus.CANCELLED } });
        if (cancelled.count !== ids.length) throw new BadRequestException('Trạng thái chỉ định cận lâm sàng vừa thay đổi, vui lòng thử lại');
        if (inv.visit.status === VisitStatus.AWAITING_RESULTS) {
          await tx.visit.update({ where: { id: inv.visitId }, data: { status: VisitStatus.WAITING, priority: Priority.BACK_FROM_LAB } });
        }
      } else {
        const rx = await tx.prescription.findUnique({ where: { visitId: inv.visitId }, include: { items: true } });
        if (rx?.status === 'DISPENSED') throw new BadRequestException('Thuốc đã phát, cần nhập trả kho trước khi hoàn tiền');
        if (rx?.status === 'PAID') {
          // Chiếm quyền hủy đơn nguyên tử: chống đua với phát thuốc tại quầy dược.
          const rxClaimed = await tx.prescription.updateMany({ where: { id: rx.id, status: 'PAID' }, data: { status: 'NOT_PURCHASED' } });
          if (rxClaimed.count === 0) throw new BadRequestException('Thuốc đã phát, cần nhập trả kho trước khi hoàn tiền');
          for (const m of inv.items.filter((i) => i.kind === 'MEDICINE')) {
            const item = rx.items.find((x) => x.id === m.refId);
            if (!item) continue;
            const resDec = await tx.medicine.updateMany({
              where: { id: item.medicineId, reserved: { gte: m.quantity } },
              data: { reserved: { decrement: m.quantity } },
            });
            if (resDec.count === 0) throw new BadRequestException('Số giữ chỗ trong kho không khớp, vui lòng kiểm tra trước khi hoàn tiền');
          }
          await this.completeVisit(tx, inv.visitId);
        }
      }
      await tx.paymentTxn.create({
        data: { invoiceId, type: 'REFUND', method: 'CASH', txnRef: `REFUND-${invoiceId}-${Date.now()}`, amount: inv.total - inv.discount, status: 'SUCCESS', responseCode: reason.slice(0, 50) },
      });
    });
    await this.audit.log(user, 'REFUND', 'Invoice', invoiceId, { status: 'PAID' }, { status: 'REFUNDED', reason });
    return { ok: true };
  }
}
