import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Prisma } = require('@prisma/client');
const { BadRequestException, ForbiddenException, NotFoundException } = require('@nestjs/common');
const { AppointmentService } = require('../dist/modules/appointment.service.js');
const { BillingService } = require('../dist/modules/billing.service.js');
const { PrismaExceptionFilter } = require('../dist/common/prisma-exception.filter.js');

const pad = (n) => String(n).padStart(2, '0');
function localDateAndSlot(offsetMinutes) {
  const d = new Date(Date.now() + offsetMinutes * 60_000);
  const dateStr = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const slot = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return { date: new Date(`${dateStr}T00:00:00.000Z`), slot };
}

function makeApptService(apptRow, patientRow = { id: 1, accountId: 10 }) {
  const prisma = {
    appointment: {
      findUnique: async () => apptRow,
      update: async ({ data }) => ({ ...apptRow, ...data }),
    },
    patient: {
      findUnique: async () => patientRow,
    },
  };
  const audit = { log: async () => undefined };
  const notify = { cancelled: async () => undefined };
  return new AppointmentService(prisma, audit, notify);
}

function makeBillingService(invRow, txOverrides = {}) {
  const tx = {
    invoice: {
      findUnique: async () => invRow,
      findUniqueOrThrow: async () => ({ ...invRow, ...txOverrides.invoiceAfter }),
      updateMany: async () => ({ count: txOverrides.invoiceUpdateCount ?? 1 }),
    },
    paymentTxn: {
      updateMany: async () => ({ count: 0 }),
      create: async ({ data }) => data,
    },
    labOrder: {
      count: async () => txOverrides.labDoneCount ?? 0,
      updateMany: async () => ({ count: txOverrides.labCancelCount ?? 0 }),
    },
    prescription: {
      findUnique: async () => txOverrides.rx ?? null,
      updateMany: async () => ({ count: txOverrides.rxUpdateCount ?? 1 }),
    },
    medicine: {
      updateMany: async () => ({ count: txOverrides.medUpdateCount ?? 1 }),
    },
    visit: {
      update: async () => ({}),
    },
    medicalRecord: {
      updateMany: async () => ({ count: 1 }),
    },
  };
  const prisma = {
    invoice: {
      findUnique: async () => invRow,
    },
    $transaction: async (fn) => fn(tx),
  };
  const audit = { log: async () => undefined };
  return new BillingService(prisma, audit);
}

describe('Black-box (Decision Table & BVA) — AppointmentService.cancel', () => {
  const patientUser = { accountId: 10, role: 'PATIENT', email: 'bn@test.vn', name: 'BN' };
  const staffUser = { accountId: 2, role: 'RECEPTIONIST', staffId: 1, email: 'lt@test.vn', name: 'LT' };

  it('T1: lý do rỗng / toàn khoảng trắng -> 400 BadRequest', async () => {
    const svc = makeApptService(null);
    await assert.rejects(() => svc.cancel(staffUser, 1, '   '), BadRequestException);
  });

  it('T2: không tìm thấy lịch hẹn -> 404 NotFound', async () => {
    const svc = makeApptService(null);
    await assert.rejects(() => svc.cancel(staffUser, 99, 'Bận'), NotFoundException);
  });

  it('T3: lịch không ở trạng thái BOOKED -> 400 BadRequest', async () => {
    const { date, slot } = localDateAndSlot(180);
    const svc = makeApptService({ id: 1, patientId: 1, status: 'CHECKED_IN', date, slot });
    await assert.rejects(() => svc.cancel(staffUser, 1, 'Bận'), BadRequestException);
  });

  it('T4 (BVA): bệnh nhân hủy trước 59 phút -> 403 Forbidden', async () => {
    const { date, slot } = localDateAndSlot(59);
    const svc = makeApptService({ id: 1, patientId: 1, status: 'BOOKED', date, slot });
    await assert.rejects(() => svc.cancel(patientUser, 1, 'Bận đột xuất'), ForbiddenException);
  });

  it('T5 (BVA): bệnh nhân hủy trước 65 phút -> Thành công (CANCELLED)', async () => {
    const { date, slot } = localDateAndSlot(65);
    const svc = makeApptService({ id: 1, patientId: 1, status: 'BOOKED', date, slot });
    const res = await svc.cancel(patientUser, 1, 'Đổi kế hoạch');
    assert.equal(res.status, 'CANCELLED');
    assert.equal(res.cancelReason, 'Đổi kế hoạch');
  });

  it('T6: lễ tân vẫn hủy được lịch còn dưới 1 giờ', async () => {
    const { date, slot } = localDateAndSlot(10);
    const svc = makeApptService({ id: 1, patientId: 1, status: 'BOOKED', date, slot });
    const res = await svc.cancel(staffUser, 1, 'Bệnh nhân gọi điện hủy');
    assert.equal(res.status, 'CANCELLED');
  });
});

describe('Black-box (Decision Table & BVA) — BillingService.setDiscount & refund', () => {
  const adminUser = { accountId: 1, role: 'ADMIN', staffId: 1, email: 'admin@test.vn', name: 'Admin' };

  it('setDiscount biên: -1, 1.5, total+1 bị từ chối; 0 và total hợp lệ', async () => {
    const inv = { id: 1, total: 100000, discount: 0, status: 'PENDING' };
    const svc = makeBillingService(inv);

    await assert.rejects(() => svc.setDiscount(adminUser, 1, -1), BadRequestException);
    await assert.rejects(() => svc.setDiscount(adminUser, 1, 100.5), BadRequestException);
    await assert.rejects(() => svc.setDiscount(adminUser, 1, 100001), BadRequestException);

    const okZero = await svc.setDiscount(adminUser, 1, 0);
    assert.equal(okZero.id, 1);
    const okMax = await svc.setDiscount(adminUser, 1, 100000);
    assert.equal(okMax.id, 1);
  });

  it('setDiscount từ chối hóa đơn đã thu tiền', async () => {
    const svc = makeBillingService({ id: 2, total: 100000, discount: 0, status: 'PAID' });
    await assert.rejects(() => svc.setDiscount(adminUser, 2, 10000), BadRequestException);
  });

  it('refund từ chối lý do rỗng, hóa đơn chưa thu, CLS đã DONE, đơn đã DISPENSED', async () => {
    const svcPaid = makeBillingService({ id: 1, type: 'FINAL', total: 50000, discount: 0, status: 'PAID', visitId: 1, items: [], visit: { status: 'COMPLETED' } });
    await assert.rejects(() => svcPaid.refund(adminUser, 1, ''), BadRequestException);

    const svcPending = makeBillingService({ id: 2, type: 'FINAL', total: 50000, discount: 0, status: 'PENDING', visitId: 1, items: [], visit: { status: 'AWAITING_PAYMENT' } });
    await assert.rejects(() => svcPending.refund(adminUser, 2, 'Hủy'), BadRequestException);

    const svcLabDone = makeBillingService(
      { id: 3, type: 'LAB', total: 50000, discount: 0, status: 'PAID', visitId: 1, items: [{ refId: 11 }], visit: { status: 'AWAITING_RESULTS' } },
      { labDoneCount: 1 },
    );
    await assert.rejects(() => svcLabDone.refund(adminUser, 3, 'Hoàn'), BadRequestException);

    const svcDispensed = makeBillingService(
      { id: 4, type: 'FINAL', total: 50000, discount: 0, status: 'PAID', visitId: 1, items: [], visit: { status: 'COMPLETED' } },
      { rx: { id: 9, status: 'DISPENSED', items: [] } },
    );
    await assert.rejects(() => svcDispensed.refund(adminUser, 4, 'Hoàn'), BadRequestException);
  });
});

describe('Black-box — PrismaExceptionFilter ánh xạ mã lỗi sang HTTP', () => {
  function runFilter(code) {
    let statusCode = null;
    let body = null;
    const res = {
      status(s) {
        statusCode = s;
        return this;
      },
      json(b) {
        body = b;
        return this;
      },
    };
    const host = { switchToHttp: () => ({ getResponse: () => res }) };
    const err = new Prisma.PrismaClientKnownRequestError(`Mock ${code}`, { code, clientVersion: '6.19.3' });
    new PrismaExceptionFilter().catch(err, host);
    return { statusCode, body };
  }

  it('P2025 -> 404, P2002 -> 409, P2003 -> 400', () => {
    assert.equal(runFilter('P2025').statusCode, 404);
    assert.equal(runFilter('P2002').statusCode, 409);
    assert.equal(runFilter('P2003').statusCode, 400);
  });
});
