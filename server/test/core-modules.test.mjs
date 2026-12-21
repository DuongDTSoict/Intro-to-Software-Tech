import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { BadRequestException } = require('@nestjs/common');
const { parseEnvContent } = require('../dist/common/env.js');
const { PaymentsController, sign } = require('../dist/modules/payments.controller.js');
const { BillingService } = require('../dist/modules/billing.service.js');
const { DoctorController, ingredientTokens, isChronicIcd } = require('../dist/modules/doctor.controller.js');
const { PharmacyController } = require('../dist/modules/pharmacy.controller.js');
const { QueueService } = require('../dist/modules/queue.service.js');

const staffUser = { accountId: 2, role: 'RECEPTIONIST', staffId: 10, email: 'lt@test.vn', name: 'LT' };
const doctorUser = { accountId: 3, role: 'DOCTOR', staffId: 5, email: 'bs@test.vn', name: 'BS An' };
const pharmaUser = { accountId: 4, role: 'PHARMACIST', staffId: 8, email: 'ds@test.vn', name: 'DS' };
const adminUser = { accountId: 1, role: 'ADMIN', staffId: 1, email: 'admin@test.vn', name: 'Admin' };

describe('Core Modules — env.ts', () => {
  it('parseEnvContent hỗ trợ export, dấu nháy, escape và comment nội dòng', () => {
    const parsed = parseEnvContent([
      '# comment dòng đầu',
      'PORT=3000 # inline comment',
      'export JWT_SECRET="abc\\n123" # comment sau quote',
      "SMTP_PASS='raw#value'",
      'EMPTY=',
    ].join('\n'));
    assert.equal(parsed.PORT, '3000');
    assert.equal(parsed.JWT_SECRET, 'abc\n123');
    assert.equal(parsed.SMTP_PASS, 'raw#value');
    assert.equal(parsed.EMPTY, '');
  });
});

describe('Core Modules — PaymentsController (VNPAY HMAC & IPN)', () => {
  function signedQuery(params) {
    return { ...params, vnp_SecureHash: sign(params) };
  }

  it('handleIpn kiểm tra chữ ký (97), không thấy đơn (01), sai số tiền (04)', async () => {
    const prisma = {
      paymentTxn: {
        findUnique: async ({ where }) =>
          where.txnRef === 'TX1' ? { id: 1, invoiceId: 9, method: 'VNPAY', amount: 150000, status: 'PENDING', txnRef: 'TX1' } : null,
      },
    };
    const ctrl = new PaymentsController(prisma, {}, { log: async () => undefined }, { emit: () => undefined });

    const rBadSig = await ctrl.handleIpn({ vnp_TxnRef: 'TX1', vnp_Amount: '15000000', vnp_SecureHash: 'deadbeef' });
    assert.equal(rBadSig.RspCode, '97');

    const rMissing = await ctrl.handleIpn(signedQuery({ vnp_TxnRef: 'NOPE', vnp_Amount: '15000000', vnp_ResponseCode: '00', vnp_TransactionStatus: '00' }));
    assert.equal(rMissing.RspCode, '01');

    const rBadAmt = await ctrl.handleIpn(signedQuery({ vnp_TxnRef: 'TX1', vnp_Amount: '100', vnp_ResponseCode: '00', vnp_TransactionStatus: '00' }));
    assert.equal(rBadAmt.RspCode, '04');
  });

  it('handleIpn chuyển giao dịch EXPIRED nhận tiền thành công sang SUCCESS_NEEDS_REFUND + AuditLog', async () => {
    let savedStatus = 'EXPIRED';
    const audits = [];
    const emits = [];
    const tx = {
      $queryRawUnsafe: async () => [],
      paymentTxn: {
        findUnique: async () => ({ id: 1, invoiceId: 9, method: 'VNPAY', amount: 150000, status: savedStatus, txnRef: 'TX_EXP' }),
        update: async ({ data }) => { savedStatus = data.status; return { status: savedStatus }; },
      },
      invoice: {
        findUnique: async () => ({ id: 9, status: 'PENDING', total: 150000, discount: 0 }),
      },
    };
    const prisma = {
      paymentTxn: {
        findUnique: async () => ({ id: 1, invoiceId: 9, method: 'VNPAY', amount: 150000, status: 'EXPIRED', txnRef: 'TX_EXP', invoice: { id: 9, visitId: 3 } }),
      },
      $transaction: async (fn) => fn(tx),
    };
    const audit = { log: async (...args) => audits.push(args) };
    const realtime = { emit: (rooms) => emits.push(rooms) };
    const ctrl = new PaymentsController(prisma, {}, audit, realtime);

    const res = await ctrl.handleIpn(signedQuery({
      vnp_TxnRef: 'TX_EXP',
      vnp_Amount: '15000000',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
      vnp_TransactionNo: '14123456',
      vnp_BankCode: 'NCB',
    }));

    assert.equal(res.RspCode, '02');
    assert.equal(savedStatus, 'SUCCESS_NEEDS_REFUND');
    assert.equal(audits.length, 1);
    assert.equal(audits[0][1], 'VNPAY_NEEDS_REFUND');
    assert.deepEqual(emits, [['billing']]);
  });

  it('handleIpn khi tồn kho thiếu lúc thanh toán online sẽ chuyển SUCCESS_NEEDS_REFUND', async () => {
    let savedStatus = 'PENDING';
    const audits = [];
    const tx = {
      $queryRawUnsafe: async () => [],
      paymentTxn: {
        findUnique: async () => ({ id: 2, invoiceId: 10, method: 'VNPAY', amount: 200000, status: savedStatus, txnRef: 'TX_OOS' }),
        update: async ({ data }) => { savedStatus = data.status; return { status: savedStatus }; },
      },
      invoice: {
        findUnique: async () => ({ id: 10, status: 'PENDING', total: 200000, discount: 0 }),
      },
    };
    const prisma = {
      paymentTxn: {
        findUnique: async () => ({ id: 2, invoiceId: 10, method: 'VNPAY', amount: 200000, status: 'PENDING', txnRef: 'TX_OOS', invoice: { id: 10, visitId: 4 } }),
      },
      $transaction: async (fn) => fn(tx),
    };
    const billing = { markPaid: async () => ({ paid: null, insufficientStock: true }) };
    const ctrl = new PaymentsController(prisma, billing, { log: async (...a) => audits.push(a) }, { emit: () => undefined });

    const res = await ctrl.handleIpn(signedQuery({
      vnp_TxnRef: 'TX_OOS',
      vnp_Amount: '20000000',
      vnp_ResponseCode: '00',
      vnp_TransactionStatus: '00',
    }));

    assert.equal(res.RspCode, '02');
    assert.equal(savedStatus, 'SUCCESS_NEEDS_REFUND');
    assert.equal(audits[0][1], 'VNPAY_NEEDS_REFUND');
  });
});

describe('Core Modules — BillingService (price snapshot, oversell, refund)', () => {
  it('setPurchase giữ nguyên phí EXAM và đơn giá thuốc đã chốt lúc lập hóa đơn', async () => {
    let createdItems = null;
    let updatedTotal = null;
    const inv = {
      id: 7,
      type: 'FINAL',
      status: 'PENDING',
      total: 170000,
      discount: 0,
      items: [
        { id: 1, kind: 'EXAM', refId: 1, name: 'Khám TMH', quantity: 1, unitPrice: 150000 },
        { id: 2, kind: 'MEDICINE', refId: 101, name: 'Paracetamol', quantity: 10, unitPrice: 2000 },
      ],
      visit: {
        prescription: {
          items: [
            { id: 101, clinicQuantity: 10, purchased: true, unitPrice: 2000, medicine: { id: 1, name: 'Paracetamol', strength: '500mg', price: 9999 } },
          ],
        },
      },
    };
    const tx = {
      $queryRawUnsafe: async () => [],
      invoice: {
        findUnique: async () => inv,
        update: async ({ data }) => {
          if (data.total !== undefined) updatedTotal = data.total;
          if (data.items?.create) createdItems = data.items.create;
          return { ...inv, total: updatedTotal ?? inv.total, discount: data.discount ?? 0 };
        },
      },
      prescriptionItem: { update: async () => ({}) },
      invoiceItem: { deleteMany: async () => ({}) },
      paymentTxn: { updateMany: async () => ({}) },
    };
    const prisma = {
      invoice: { findUnique: async () => ({ id: 7, type: 'FINAL', total: 170000, discount: 0 }) },
      $transaction: async (fn) => fn(tx),
    };
    const svc = new BillingService(prisma, { log: async () => undefined });
    await svc.setPurchase(staffUser, 7, [101]);

    assert.equal(updatedTotal, 170000);
    assert.equal(createdItems.find((i) => i.kind === 'EXAM').unitPrice, 150000);
    assert.equal(createdItems.find((i) => i.kind === 'MEDICINE').unitPrice, 2000);
  });

  it('markPaid chặn oversell khi tồn khả dụng nhỏ hơn số cần giữ chỗ', async () => {
    const tx = {
      $queryRawUnsafe: async () => [],
      invoice: {
        findUnique: async () => ({
          id: 1,
          visitId: 5,
          type: 'FINAL',
          status: 'PENDING',
          items: [{ kind: 'MEDICINE', refId: 10, quantity: 5 }],
        }),
      },
      prescription: {
        findUnique: async () => ({ id: 3, items: [{ id: 10, medicineId: 1 }] }),
      },
      medicine: {
        findUniqueOrThrow: async () => ({ id: 1, name: 'Amoxicillin', unit: 'viên', reserved: 8, lots: [{ quantity: 10 }] }),
      },
    };
    const svc = new BillingService({}, { log: async () => undefined });
    await assert.rejects(() => svc.markPaid(tx, 1, 10), BadRequestException);
    const soft = await svc.markPaid(tx, 1, 10, { allowNeedsRefund: true });
    assert.equal(soft.insufficientStock, true);
    assert.equal(soft.paid, null);
  });

  it('refund happy path trả giữ chỗ kho và ghi nhận đúng phương thức VNPAY gốc', async () => {
    let decReserved = 0;
    let refundTxn = null;
    const inv = {
      id: 22,
      visitId: 44,
      type: 'FINAL',
      status: 'PAID',
      total: 180000,
      discount: 10000,
      items: [{ kind: 'MEDICINE', refId: 201, quantity: 6 }],
      visit: { status: 'AWAITING_DISPENSE', priority: 2 },
      txns: [{ type: 'PAY', method: 'VNPAY', status: 'SUCCESS' }],
    };
    const tx = {
      $queryRawUnsafe: async () => [],
      invoice: {
        findUnique: async () => inv,
        updateMany: async () => ({ count: 1 }),
      },
      prescription: {
        findUnique: async () => ({ id: 8, status: 'PAID', items: [{ id: 201, medicineId: 3 }] }),
        updateMany: async () => ({ count: 1 }),
      },
      medicine: {
        updateMany: async ({ data }) => { decReserved += data.reserved.decrement; return { count: 1 }; },
      },
      visit: { update: async () => ({}) },
      medicalRecord: { updateMany: async () => ({ count: 1 }) },
      paymentTxn: { create: async ({ data }) => { refundTxn = data; return data; } },
    };
    const prisma = {
      invoice: { findUnique: async () => ({ id: 22, visitId: 44 }) },
      $transaction: async (fn) => fn(tx),
    };
    const svc = new BillingService(prisma, { log: async () => undefined });
    const res = await svc.refund(adminUser, 22, 'Khách đổi ý');

    assert.equal(res.ok, true);
    assert.equal(decReserved, 6);
    assert.equal(refundTxn.type, 'REFUND');
    assert.equal(refundTxn.method, 'VNPAY');
    assert.equal(refundTxn.amount, 170000);
  });
});

describe('Core Modules — DoctorController (combo allergy & ICD-10 30/90d)', () => {
  it('ingredientTokens & isChronicIcd tách hoạt chất phối hợp và nhận diện ICD-10', () => {
    assert.deepEqual(ingredientTokens('Amoxicillin + Acid clavulanic'), ['amoxicillin', 'acid clavulanic']);
    assert.equal(isChronicIcd('K21.9'), true);
    assert.equal(isChronicIcd('J00'), false);
    assert.equal(isChronicIcd('INVALID'), false);
  });

  it('prescribe bắt dị ứng thuốc phối hợp và đòi overrideReason', async () => {
    const prisma = {
      visit: {
        findUnique: async () => ({
          id: 1,
          doctorId: 5,
          patientId: 2,
          status: 'IN_EXAM',
          record: { icd10: 'J01' },
          patient: { allergies: 'Penicillin, Amoxicillin' },
        }),
      },
      medicine: {
        findMany: async () => [
          { id: 9, name: 'Augmentin', activeIngredient: 'Amoxicillin + Acid clavulanic', active: true, unit: 'viên', doseUnit: 'viên', dosesPerUnit: 1, price: 12000, reserved: 0, lots: [{ quantity: 50 }] },
        ],
      },
    };
    // History query expects visit.findMany
    prisma.visit.findMany = async () => [];
    const ctrl = new DoctorController(prisma, {}, {}, {}, { log: async () => undefined });
    await assert.rejects(
      () => ctrl.prescribe(doctorUser, 1, { items: [{ medicineId: 9, dosePerTime: 1, timesPerDay: 2, days: 5 }] }),
      (err) => err instanceof BadRequestException && err.getResponse().warnings?.length === 1,
    );
  });

  it('finish chặn kết thúc nếu đơn có dòng >30 ngày khi chẩn đoán cuối là bệnh cấp tính J00', async () => {
    const visit = {
      id: 2,
      doctorId: 5,
      patientId: 3,
      status: 'IN_EXAM',
      record: { icd10: 'J00', diagnosis: 'Viêm mũi họng cấp' },
      prescription: { items: [{ id: 1, days: 45 }] },
    };
    const tx = {
      $queryRawUnsafe: async () => [],
      visit: { findUnique: async () => visit },
    };
    const prisma = {
      visit: { findUnique: async () => visit },
      $transaction: async (fn) => fn(tx),
    };
    const ctrl = new DoctorController(prisma, {}, {}, {}, { log: async () => undefined });
    await assert.rejects(() => ctrl.finish(doctorUser, 2, {}), BadRequestException);
  });
});

describe('Core Modules — PharmacyController (FEFO) & QueueService (priority)', () => {
  it('dispense phát theo thứ tự lô hạn dùng gần nhất trước (FEFO)', async () => {
    const lots = [
      { id: 11, lotNo: 'LO-SOON', expiry: new Date('2027-01-15T00:00:00.000Z'), quantity: 3 },
      { id: 12, lotNo: 'LO-LATER', expiry: new Date('2027-06-30T00:00:00.000Z'), quantity: 10 },
    ];
    const tx = {
      $queryRawUnsafe: async () => [],
      prescription: {
        findUnique: async () => ({
          id: 5,
          visitId: 9,
          status: 'PAID',
          items: [{ id: 1, medicineId: 2, purchased: true, clinicQuantity: 5, medicine: { name: 'Paracetamol', unit: 'viên' } }],
        }),
        updateMany: async () => ({ count: 1 }),
      },
      batch: {
        findMany: async () => lots,
        updateMany: async () => ({ count: 1 }),
      },
      stockTxn: { create: async () => ({}) },
      medicine: { updateMany: async () => ({ count: 1 }) },
      visit: { findUniqueOrThrow: async () => ({ id: 9, status: 'AWAITING_DISPENSE' }) },
    };
    const prisma = {
      prescription: { findUnique: async () => ({ id: 5, visitId: 9 }) },
      $transaction: async (fn) => fn(tx),
    };
    let completed = false;
    const billing = { completeVisit: async () => { completed = true; } };
    const ctrl = new PharmacyController(prisma, billing, { log: async () => undefined });
    const res = await ctrl.dispense(pharmaUser, 5);

    assert.equal(res.ok, true);
    assert.deepEqual(res.picked.map((p) => [p.lotNo, p.quantity]), [['LO-SOON', 3], ['LO-LATER', 2]]);
    assert.equal(completed, true);
  });

  it('QueueService.aheadInfo đếm đúng số người phía trước và số người ưu tiên chen lên', async () => {
    const waiting = [
      { id: 101, priority: 1, queueNo: 8, status: 'WAITING' },
      { id: 102, priority: 2, queueNo: 1, status: 'WAITING' },
      { id: 103, priority: 2, queueNo: 2, status: 'WAITING' },
    ];
    const prisma = {
      visit: {
        findUnique: async () => ({ id: 103, doctorId: 5, date: new Date('2026-12-21T00:00:00.000Z'), priority: 2, queueNo: 2, status: 'WAITING' }),
        findMany: async () => waiting,
      },
    };
    const qs = new QueueService(prisma);
    const info = await qs.aheadInfo(103);
    assert.deepEqual(info, { ahead: 2, priorityAhead: 1 });
  });
});
