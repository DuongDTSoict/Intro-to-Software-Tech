import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { Prisma } = require('@prisma/client');
const { BadRequestException, ForbiddenException, NotFoundException } = require('@nestjs/common');
const { AppointmentService } = require('../dist/modules/appointment.service.js');
const { BillingService } = require('../dist/modules/billing.service.js');
const { PrismaExceptionFilter } = require('../dist/common/prisma-exception.filter.js');

const FIXED_NOW = new Date('2026-12-21T03:00:00.000Z'); // 10:00 GMT+7

function vnDateAndSlot(nowMs, offsetMinutes) {
  const vn = new Date(nowMs + 7 * 3600_000 + offsetMinutes * 60_000);
  const p = (n) => String(n).padStart(2, '0');
  const dateStr = `${vn.getUTCFullYear()}-${p(vn.getUTCMonth() + 1)}-${p(vn.getUTCDate())}`;
  const slot = `${p(vn.getUTCHours())}:${p(vn.getUTCMinutes())}`;
  return { date: new Date(`${dateStr}T00:00:00.000Z`), slot };
}

function makeApptService(apptRow, patientRow = { id: 1, accountId: 10 }) {
  let state = apptRow ? { ...apptRow } : null;
  const tx = {
    $queryRawUnsafe: async () => [],
    appointment: {
      updateMany: async ({ where, data }) => {
        if (!state || state.id !== where.id || state.status !== where.status) return { count: 0 };
        state = { ...state, ...data };
        return { count: 1 };
      },
      findUniqueOrThrow: async () => state,
    },
  };
  const prisma = {
    appointment: {
      findUnique: async () => state,
      update: async ({ data }) => {
        state = { ...state, ...data };
        return state;
      },
    },
    patient: {
      findUnique: async () => patientRow,
    },
    $transaction: async (fn) => fn(tx),
  };
  const audit = { log: async () => undefined };
  const notify = { cancelled: async () => undefined };
  return new AppointmentService(prisma, audit, notify);
}

function makeBillingService(invRow, txOverrides = {}) {
  const tx = {
    $queryRawUnsafe: async () => [],
    invoice: {
      findUnique: async () => invRow,
      findUniqueOrThrow: async () => ({ ...invRow, ...txOverrides.invoiceAfter }),
      updateMany: async ({ where }) => {
        if (where.total?.gte !== undefined && invRow.total < where.total.gte) return { count: 0 };
        return { count: txOverrides.invoiceUpdateCount ?? 1 };
      },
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
    const { date, slot } = vnDateAndSlot(FIXED_NOW.getTime(), 180);
    const svc = makeApptService({ id: 1, patientId: 1, status: 'CHECKED_IN', date, slot });
    await assert.rejects(() => svc.cancel(staffUser, 1, 'Bận'), BadRequestException);
  });

  it('T4 (BVA chính xác với mock.timers): bệnh nhân hủy trước 59 phút -> 403 Forbidden', async () => {
    mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
    try {
      const { date, slot } = vnDateAndSlot(FIXED_NOW.getTime(), 59);
      const svc = makeApptService({ id: 1, patientId: 1, status: 'BOOKED', date, slot });
      await assert.rejects(() => svc.cancel(patientUser, 1, 'Bận đột xuất'), ForbiddenException);
    } finally {
      mock.timers.reset();
    }
  });

  it('T5 (BVA chính xác với mock.timers): bệnh nhân hủy đúng 60 phút -> Thành công (CANCELLED)', async () => {
    mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
    try {
      const { date, slot } = vnDateAndSlot(FIXED_NOW.getTime(), 60);
      const svc = makeApptService({ id: 1, patientId: 1, status: 'BOOKED', date, slot });
      const res = await svc.cancel(patientUser, 1, 'Đổi kế hoạch');
      assert.equal(res.status, 'CANCELLED');
      assert.equal(res.cancelReason, 'Đổi kế hoạch');
    } finally {
      mock.timers.reset();
    }
  });

  it('T6: lễ tân vẫn hủy được lịch còn dưới 1 giờ', async () => {
    mock.timers.enable({ apis: ['Date'], now: FIXED_NOW });
    try {
      const { date, slot } = vnDateAndSlot(FIXED_NOW.getTime(), 10);
      const svc = makeApptService({ id: 1, patientId: 1, status: 'BOOKED', date, slot });
      const res = await svc.cancel(staffUser, 1, 'Bệnh nhân gọi điện hủy');
      assert.equal(res.status, 'CANCELLED');
    } finally {
      mock.timers.reset();
    }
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
    const svcPaid = makeBillingService({ id: 1, type: 'FINAL', total: 50000, discount: 0, status: 'PAID', visitId: 1, items: [], txns: [], visit: { status: 'COMPLETED', priority: 2 } });
    await assert.rejects(() => svcPaid.refund(adminUser, 1, ''), BadRequestException);

    const svcPending = makeBillingService({ id: 2, type: 'FINAL', total: 50000, discount: 0, status: 'PENDING', visitId: 1, items: [], txns: [], visit: { status: 'AWAITING_PAYMENT', priority: 2 } });
    await assert.rejects(() => svcPending.refund(adminUser, 2, 'Hủy'), BadRequestException);

    const svcLabDone = makeBillingService(
      { id: 3, type: 'LAB', total: 50000, discount: 0, status: 'PAID', visitId: 1, items: [{ refId: 11 }], txns: [], visit: { status: 'AWAITING_RESULTS', priority: 2 } },
      { labDoneCount: 1 },
    );
    await assert.rejects(() => svcLabDone.refund(adminUser, 3, 'Hoàn'), BadRequestException);

    const svcDispensed = makeBillingService(
      { id: 4, type: 'FINAL', total: 50000, discount: 0, status: 'PAID', visitId: 1, items: [], txns: [], visit: { status: 'COMPLETED', priority: 2 } },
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

  it('P2025 -> 404, P2002 -> 409, P2003 -> 400, P2000/P2020 -> 400, P2034 -> 409', () => {
    assert.equal(runFilter('P2025').statusCode, 404);
    assert.equal(runFilter('P2002').statusCode, 409);
    assert.equal(runFilter('P2003').statusCode, 400);
    assert.equal(runFilter('P2000').statusCode, 400);
    assert.equal(runFilter('P2020').statusCode, 400);
    assert.equal(runFilter('P2034').statusCode, 409);
  });
});
