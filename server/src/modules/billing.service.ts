import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser } from '../common/auth';
import { InvoiceStatus, LabStatus, Priority, VisitStatus } from '../common/constants';
import { lockMedicines, lockRow } from '../common/db-locks';
import { dateOnly, INT_MAX, nonNegInt, posInt, reqArr, reqStr, todayStr } from '../common/util';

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

function assertSafeTotal(total: number) {
  if (!Number.isSafeInteger(total) || total < 0 || total > INT_MAX) {
    throw new BadRequestException('Tổng tiền hóa đơn không hợp lệ hoặc vượt giới hạn');
  }
}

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
    const total = items.reduce((s, i) => s + i.unitPrice, 0);
    assertSafeTotal(total);
    return tx.invoice.create({
      data: { visitId, type: 'LAB', total, items: { create: items } },
    });
  }

  /** LT5 loại 2: hóa đơn cuối lượt = tiền khám + phần thuốc bệnh nhân mua tại phòng khám (chốt giá lúc lập). */
  async createFinalInvoice(tx: Tx, visitId: number) {
    const visit = await tx.visit.findUniqueOrThrow({
      where: { id: visitId },
      include: { doctor: true, prescription: { include: { items: { include: { medicine: true } } } } },
    });
    const exam =
      (await tx.service.findFirst({ where: { type: 'EXAM', active: true, specialtyId: visit.doctor.specialtyId }, orderBy: { id: 'asc' } })) ??
      (await tx.service.findFirst({ where: { type: 'EXAM', active: true }, orderBy: { id: 'asc' } })) ??
      // Mọi dịch vụ khám đều bị tắt: vẫn tính phí theo dịch vụ của chuyên khoa, không lập hóa đơn thiếu tiền khám.
      (await tx.service.findFirst({ where: { type: 'EXAM', specialtyId: visit.doctor.specialtyId }, orderBy: { id: 'asc' } }));
    const items: Prisma.InvoiceItemCreateWithoutInvoiceInput[] = [];
    if (exam) items.push({ kind: 'EXAM', refId: exam.id, name: exam.name, quantity: 1, unitPrice: exam.price });
    for (const it of visit.prescription?.items ?? []) {
      if (it.purchased && it.clinicQuantity > 0) {
        const unitPrice = it.unitPrice ?? it.medicine.price;
        items.push({ kind: 'MEDICINE', refId: it.id, name: `${it.medicine.name} ${it.medicine.strength ?? ''}`.trim(), quantity: it.clinicQuantity, unitPrice });
      }
    }
    const total = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
    assertSafeTotal(total);
    return tx.invoice.create({
      data: { visitId, type: 'FINAL', total, items: { create: items } },
    });
  }

  /**
   * Bệnh nhân chọn mua toàn bộ, một phần hoặc không mua thuốc:
   * - Khóa dòng Invoice (UPDLOCK, HOLDLOCK) để chống đua với payCash / handleIpn / setDiscount.
   * - Giữ nguyên dòng phí khám (EXAM) và đơn giá thuốc đã chốt lúc lập hóa đơn.
   */
  async setPurchase(user: AuthUser, invoiceId: number, purchasedItemIds: number[]) {
    const cleanIds = reqArr(purchasedItemIds, 'Danh sách thuốc không hợp lệ').map((x) => posInt(x, 'Mã dòng thuốc'));
    const pre = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, type: true, total: true, discount: true } });
    if (!pre || pre.type !== 'FINAL') throw new NotFoundException('Không tìm thấy hóa đơn cuối lượt');

    const updated = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Invoice', invoiceId);
      const current = await tx.invoice.findUnique({
        where: { id: invoiceId },
        include: {
          items: true,
          visit: { include: { prescription: { include: { items: { include: { medicine: true } } } } } },
        },
      });
      if (!current || current.type !== 'FINAL') throw new NotFoundException('Không tìm thấy hóa đơn cuối lượt');
      if (current.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');

      const prevMedPrices = new Map<number, number>();
      const preservedItems: Prisma.InvoiceItemCreateWithoutInvoiceInput[] = [];
      for (const item of current.items) {
        if (item.kind === 'MEDICINE' && item.refId != null) prevMedPrices.set(item.refId, item.unitPrice);
        else preservedItems.push({ kind: item.kind, refId: item.refId, name: item.name, quantity: item.quantity, unitPrice: item.unitPrice });
      }

      const rxItems = current.visit.prescription?.items ?? [];
      const nextMedItems: Prisma.InvoiceItemCreateWithoutInvoiceInput[] = [];
      for (const it of rxItems) {
        const purchased = it.clinicQuantity > 0 && cleanIds.includes(it.id);
        await tx.prescriptionItem.update({ where: { id: it.id }, data: { purchased } });
        if (purchased) {
          const unitPrice = prevMedPrices.get(it.id) ?? it.unitPrice ?? it.medicine.price;
          nextMedItems.push({
            kind: 'MEDICINE',
            refId: it.id,
            name: `${it.medicine.name} ${it.medicine.strength ?? ''}`.trim(),
            quantity: it.clinicQuantity,
            unitPrice,
          });
        }
      }

      const items = [...preservedItems, ...nextMedItems];
      const total = items.reduce((s, i) => s + i.quantity * i.unitPrice, 0);
      assertSafeTotal(total);
      const discount = Math.min(current.discount, total);

      await tx.invoice.update({ where: { id: invoiceId }, data: { total, discount } });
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
      { total: pre.total, discount: pre.discount },
      { total: updated.total, discount: updated.discount, itemIds: cleanIds },
    );
    return updated;
  }

  async setDiscount(user: AuthUser, invoiceId: number, discount: number) {
    const d = nonNegInt(discount, 'Giảm giá');
    const { before, updated } = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Invoice', invoiceId);
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
      if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu tiền không được sửa');
      if (d > inv.total) throw new BadRequestException('Giảm giá không được lớn hơn tổng tiền');
      const guard = await tx.invoice.updateMany({
        where: { id: invoiceId, status: InvoiceStatus.PENDING, total: { gte: d } },
        data: { discount: d },
      });
      if (guard.count === 0) throw new BadRequestException('Không thể cập nhật giảm giá, vui lòng tải lại hóa đơn');
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      return { before: inv, updated: await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceInclude }) };
    });
    if (before.discount !== d) {
      await this.audit.log(user, 'DISCOUNT', 'Invoice', invoiceId, { total: before.total, discount: before.discount }, { total: before.total, discount: d });
    }
    return updated;
  }

  /**
   * LT6: thu tiền mặt (khóa Invoice + kiểm tra tồn kho khả dụng trước khi ghi nhận PAID).
   * expectedAmount: số tiền lễ tân nhìn thấy và đã nhận. Khóa dòng chỉ xếp thứ tự hai thao tác, không biết khách
   * đưa bao nhiêu; nếu hóa đơn vừa đổi ở máy khác thì phải từ chối thay vì ghi nhận đủ số tiền mới.
   */
  async payCash(user: AuthUser, invoiceId: number, expectedAmount?: number) {
    const pre = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { visitId: true } });
    if (!pre) throw new NotFoundException('Không tìm thấy hóa đơn');
    const { result, beforeStatus, amount } = await this.prisma.$transaction(async (tx) => {
      // Thứ tự khóa toàn cục Visit -> Invoice (đồng bộ với cancelLabInvoice/refund, tránh deadlock).
      await lockRow(tx, 'Visit', pre.visitId);
      await lockRow(tx, 'Invoice', invoiceId);
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId } });
      if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
      if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn không còn chờ thu');
      const net = inv.total - inv.discount;
      assertSafeTotal(net);
      if (expectedAmount !== undefined && expectedAmount !== net) {
        throw new ConflictException(`Hóa đơn vừa thay đổi, số phải thu hiện là ${net.toLocaleString('vi-VN')} đ. Vui lòng kiểm tra lại trước khi thu.`);
      }

      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      const { paid } = await this.markPaid(tx, invoiceId, user.staffId);
      await tx.paymentTxn.create({
        data: { invoiceId, type: 'PAY', method: 'CASH', txnRef: `CASH-${invoiceId}-${Date.now()}`, amount: net, status: 'SUCCESS', responseCode: '00' },
      });
      return { result: paid!, beforeStatus: inv.status, amount: net };
    });
    await this.audit.log(user, 'PAY', 'Invoice', invoiceId, { status: beforeStatus }, { status: InvoiceStatus.PAID, amount });
    return result;
  }

  /**
   * Số lượng cần giữ theo từng thuốc của hóa đơn; khóa Medicine (ID tăng dần) rồi kiểm tồn khả dụng còn hạn.
   * shortage: thông báo thuốc thiếu đầu tiên, null nếu đủ hàng.
   */
  async checkStock(tx: Tx, inv: { visitId: number; type: string; items: { kind: string; refId: number | null; quantity: number }[] }) {
    const medItems = inv.type === 'FINAL' ? inv.items.filter((i) => i.kind === 'MEDICINE') : [];
    const qtyByMed = new Map<number, number>();
    if (!medItems.length) return { rx: null, qtyByMed, shortage: null as string | null };
    const rx = await tx.prescription.findUnique({ where: { visitId: inv.visitId }, include: { items: true } });
    if (!rx) throw new BadRequestException('Đơn thuốc không tồn tại cho hóa đơn này');
    for (const m of medItems) {
      const rxItem = rx.items.find((x) => x.id === m.refId);
      if (!rxItem) throw new BadRequestException('Đơn thuốc vừa thay đổi và không còn khớp hóa đơn');
      qtyByMed.set(rxItem.medicineId, (qtyByMed.get(rxItem.medicineId) ?? 0) + m.quantity);
    }
    await lockMedicines(tx, [...qtyByMed.keys()]);
    const today = dateOnly(todayStr());
    let shortage: string | null = null;
    for (const [medicineId, needQty] of qtyByMed.entries()) {
      const med = await tx.medicine.findUniqueOrThrow({
        where: { id: medicineId },
        include: { lots: { where: { quantity: { gt: 0 }, expiry: { gte: today } }, select: { quantity: true } } },
      });
      const available = med.lots.reduce((s, l) => s + l.quantity, 0) - med.reserved;
      if (available < needQty) {
        shortage = `Không đủ tồn kho khả dụng cho ${med.name} (cần ${needQty}, còn ${Math.max(0, available)} ${med.unit})`;
        break;
      }
    }
    return { rx, qtyByMed, shortage };
  }

  /**
   * Chuyển hóa đơn PENDING -> PAID, kiểm tra tồn khả dụng còn hạn (dưới khóa Medicine) chống oversell.
   * Caller phải đang giữ lockRow(tx, 'Invoice', invoiceId).
   */
  async markPaid(
    tx: Tx,
    invoiceId: number,
    staffId?: number,
    opts?: { allowNeedsRefund?: boolean },
  ): Promise<{ paid: any | null; insufficientStock: boolean }> {
    const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { items: true } });
    if (!inv || inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn không còn chờ thu');

    const { rx, qtyByMed, shortage } = await this.checkStock(tx, inv);
    if (shortage) {
      if (opts?.allowNeedsRefund) return { paid: null, insufficientStock: true };
      throw new BadRequestException(shortage);
    }
    // Đủ hàng -> giữ chỗ trong kho.
    for (const [medicineId, needQty] of qtyByMed.entries()) {
      await tx.medicine.update({ where: { id: medicineId }, data: { reserved: { increment: needQty } } });
    }

    const res = await tx.invoice.updateMany({
      where: { id: invoiceId, status: InvoiceStatus.PENDING },
      data: { status: InvoiceStatus.PAID, paidAt: new Date(), createdById: staffId },
    });
    if (res.count === 0) throw new BadRequestException('Hóa đơn không còn chờ thu');

    if (inv.type === 'LAB') {
      const ids = inv.items.map((i) => i.refId!).filter(Boolean);
      await tx.labOrder.updateMany({ where: { id: { in: ids }, status: LabStatus.PENDING_PAYMENT }, data: { status: LabStatus.PAID } });
      await tx.visit.updateMany({ where: { id: inv.visitId, status: VisitStatus.AWAITING_LAB_PAYMENT }, data: { status: VisitStatus.AWAITING_RESULTS } });
    } else if (rx) {
      await tx.prescription.update({ where: { id: rx.id }, data: { status: 'PAID' } });
      await tx.visit.updateMany({ where: { id: inv.visitId, status: VisitStatus.AWAITING_PAYMENT }, data: { status: VisitStatus.AWAITING_DISPENSE } });
    } else {
      const existingRx = await tx.prescription.findUnique({ where: { visitId: inv.visitId } });
      if (existingRx && existingRx.status === 'DRAFT') {
        await tx.prescription.update({ where: { id: existingRx.id }, data: { status: 'NOT_PURCHASED' } });
      }
      await this.completeVisit(tx, inv.visitId);
    }
    const paid = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: invoiceInclude });
    return { paid, insufficientStock: false };
  }

  async completeVisit(tx: Tx, visitId: number) {
    await tx.visit.update({ where: { id: visitId }, data: { status: VisitStatus.COMPLETED } });
    // Khám và kê đơn, quy tắc 4: bệnh án khóa khi lượt khám hoàn tất.
    await tx.medicalRecord.updateMany({ where: { visitId }, data: { locked: true } });
  }

  /** Bệnh nhân không đồng ý làm cận lâm sàng: lễ tân hủy chỉ định, lượt khám trở lại Chờ khám (giữ ưu tiên cao hơn). */
  async cancelLabInvoice(user: AuthUser, invoiceId: number) {
    const pre = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, type: true, visitId: true } });
    if (!pre || pre.type !== 'LAB') throw new NotFoundException('Không tìm thấy hóa đơn cận lâm sàng');

    const { status, total } = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', pre.visitId);
      await lockRow(tx, 'Invoice', invoiceId);
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { items: true } });
      if (!inv || inv.type !== 'LAB') throw new NotFoundException('Không tìm thấy hóa đơn cận lâm sàng');
      if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn đã thu; cần quản trị viên duyệt hoàn tiền');
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: InvoiceStatus.CANCELLED } });
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      await tx.labOrder.updateMany({
        where: { id: { in: inv.items.map((i) => i.refId!).filter(Boolean) }, status: LabStatus.PENDING_PAYMENT },
        data: { status: LabStatus.CANCELLED },
      });
      const visit = await tx.visit.findUnique({ where: { id: inv.visitId }, select: { priority: true, status: true } });
      if (visit && visit.status === VisitStatus.AWAITING_LAB_PAYMENT) {
        await tx.visit.update({
          where: { id: inv.visitId },
          data: { status: VisitStatus.WAITING, priority: Math.min(visit.priority, Priority.BACK_FROM_LAB) },
        });
      }
      return { status: inv.status, total: inv.total };
    });
    await this.audit.log(user, 'CANCEL', 'Invoice', invoiceId, { status }, { status: InvoiceStatus.CANCELLED, total });
    return { ok: true };
  }

  /** Giao dịch VNPAY đã trừ tiền khách nhưng không ghi nhận được vào hóa đơn, chờ quản trị viên hoàn. */
  needsRefund() {
    return this.prisma.paymentTxn.findMany({
      where: { method: 'VNPAY', type: 'PAY', status: 'SUCCESS_NEEDS_REFUND' },
      include: { invoice: { include: { visit: { include: { patient: { select: { code: true, fullName: true, phone: true } } } } } } },
      orderBy: { id: 'desc' },
    });
  }

  async resolveNeedsRefund(user: AuthUser, txnId: number, reason: string) {
    const cleanReason = reqStr(reason, 'Nhập mã tham chiếu hoặc ghi chú hoàn tiền', 500);
    const txn = await this.prisma.paymentTxn.findUnique({ where: { id: txnId } });
    if (!txn) throw new NotFoundException('Không tìm thấy giao dịch');
    const claimed = await this.prisma.paymentTxn.updateMany({ where: { id: txnId, status: 'SUCCESS_NEEDS_REFUND' }, data: { status: 'REFUNDED' } });
    if (claimed.count === 0) throw new BadRequestException('Giao dịch không ở trạng thái cần hoàn tiền');
    await this.audit.log(user, 'VNPAY_REFUNDED', 'Invoice', txn.invoiceId, { status: 'SUCCESS_NEEDS_REFUND' }, { status: 'REFUNDED', txnRef: txn.txnRef, amount: txn.amount, reason: cleanReason });
    return { ok: true };
  }

  /** Thanh toán và kho, quy tắc 4: hóa đơn đã thu chỉ được hoàn tiền, có quản trị viên duyệt. */
  async refund(user: AuthUser, invoiceId: number, reason: string) {
    const cleanReason = reqStr(reason, 'Nhập lý do hoàn tiền', 500);
    const pre = await this.prisma.invoice.findUnique({ where: { id: invoiceId }, select: { id: true, visitId: true } });
    if (!pre) throw new NotFoundException('Không tìm thấy hóa đơn');

    await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Visit', pre.visitId);
      await lockRow(tx, 'Invoice', invoiceId);
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { items: true, visit: true, txns: true } });
      if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
      if (inv.status !== InvoiceStatus.PAID) throw new BadRequestException('Chỉ hoàn tiền hóa đơn đã thu');

      const claimed = await tx.invoice.updateMany({ where: { id: invoiceId, status: InvoiceStatus.PAID }, data: { status: InvoiceStatus.REFUNDED } });
      if (claimed.count === 0) throw new BadRequestException('Chỉ hoàn tiền hóa đơn đã thu');

      if (inv.type === 'LAB') {
        const ids = inv.items.map((i) => i.refId!).filter(Boolean);
        const done = await tx.labOrder.count({ where: { id: { in: ids }, status: LabStatus.DONE } });
        if (done) throw new BadRequestException('Đã có kết quả cận lâm sàng, không thể hoàn tiền');
        const cancelled = await tx.labOrder.updateMany({ where: { id: { in: ids }, status: LabStatus.PAID }, data: { status: LabStatus.CANCELLED } });
        if (cancelled.count !== ids.length) throw new BadRequestException('Trạng thái chỉ định cận lâm sàng vừa thay đổi, vui lòng thử lại');
        if (inv.visit.status === VisitStatus.AWAITING_RESULTS) {
          await tx.visit.update({
            where: { id: inv.visitId },
            data: { status: VisitStatus.WAITING, priority: Math.min(inv.visit.priority, Priority.BACK_FROM_LAB) },
          });
        }
      } else {
        const rx = await tx.prescription.findUnique({ where: { visitId: inv.visitId }, include: { items: true } });
        if (rx?.status === 'DISPENSED') throw new BadRequestException('Thuốc đã phát, cần nhập trả kho trước khi hoàn tiền');
        if (rx?.status === 'PAID') {
          const rxClaimed = await tx.prescription.updateMany({ where: { id: rx.id, status: 'PAID' }, data: { status: 'NOT_PURCHASED' } });
          if (rxClaimed.count === 0) throw new BadRequestException('Thuốc đã phát, cần nhập trả kho trước khi hoàn tiền');
          const decByMed = new Map<number, number>();
          for (const m of inv.items.filter((i) => i.kind === 'MEDICINE')) {
            const item = rx.items.find((x) => x.id === m.refId);
            if (!item) continue;
            decByMed.set(item.medicineId, (decByMed.get(item.medicineId) ?? 0) + m.quantity);
          }
          await lockMedicines(tx, [...decByMed.keys()]);
          for (const [medicineId, qty] of decByMed.entries()) {
            const resDec = await tx.medicine.updateMany({
              where: { id: medicineId, reserved: { gte: qty } },
              data: { reserved: { decrement: qty } },
            });
            if (resDec.count === 0) throw new BadRequestException('Số giữ chỗ trong kho không khớp, vui lòng kiểm tra trước khi hoàn tiền');
          }
          await this.completeVisit(tx, inv.visitId);
        }
      }

      const paidTxn = inv.txns.find((t) => t.type === 'PAY' && t.status === 'SUCCESS');
      const refundMethod = paidTxn?.method === 'VNPAY' ? 'VNPAY' : 'CASH';
      await tx.paymentTxn.create({
        data: {
          invoiceId,
          type: 'REFUND',
          method: refundMethod,
          txnRef: `REFUND-${invoiceId}-${Date.now()}`,
          amount: inv.total - inv.discount,
          status: 'SUCCESS',
          responseCode: cleanReason.slice(0, 50),
        },
      });
    });

    await this.audit.log(user, 'REFUND', 'Invoice', invoiceId, { status: 'PAID' }, { status: 'REFUNDED', reason: cleanReason });
    return { ok: true };
  }
}
