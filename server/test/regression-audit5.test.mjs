import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

// Hồi quy cho đợt rà soát độc lập (sau Đợt 6): mỗi ca ứng với một lỗi từng lọt qua các đợt trước.
const require = createRequire(import.meta.url);
const { AuthGuard, pwdSig } = require('../dist/common/auth.js');
const { parseEnvContent } = require('../dist/common/env.js');
const { parseEnvContent: parseEnvCjs } = require('../scripts/load-env.cjs');
const { PrismaExceptionFilter } = require('../dist/common/prisma-exception.filter.js');
const { ensureDbConstraints } = require('../dist/common/db-constraints.js');
const { BillingService } = require('../dist/modules/billing.service.js');
const { PaymentsController, sign } = require('../dist/modules/payments.controller.js');
const { QueueService } = require('../dist/modules/queue.service.js');
const { DoctorController } = require('../dist/modules/doctor.controller.js');
const { ReceptionController } = require('../dist/modules/reception.controller.js');
const { PatientController, patientData } = require('../dist/modules/patient.controller.js');
const { AuthController } = require('../dist/modules/auth.controller.js');

const user = { accountId: 2, role: 'RECEPTIONIST', staffId: 10, email: 'lt@test.vn', name: 'LT' };
const NOON = new Date('2026-12-21T07:00:00.000Z'); // 14:00 GMT+7
const DAY = new Date('2026-12-21T00:00:00.000Z');
const silent = { log: async () => undefined };
const auditSpy = () => {
  const calls = [];
  return { calls, log: async (...a) => { calls.push(a); } };
};
const status = (code) => (e) => e?.getStatus?.() === code;

describe('Xác thực', () => {
  const acc = { id: 7, status: 'ACTIVE', role: 'RECEPTIONIST', email: 'a@b.c', passwordHash: 'h', lockedUntil: new Date(Date.now() + 600_000), staff: { id: 1, active: true, doctorType: null, fullName: 'A' } };

  it('khóa tạm do nhập sai mật khẩu không đá phiên đang đăng nhập', async () => {
    const guard = new AuthGuard({ verify: () => ({ accountId: 7, pwdSig: pwdSig('h') }) }, { getAllAndOverride: () => undefined }, { account: { findUnique: async () => acc } });
    const ctx = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => ({ headers: { authorization: 'Bearer x' } }) }) };
    assert.equal(await guard.canActivate(ctx), true);
  });

  it('gửi OTP thất bại thì báo lỗi và xóa mã để gửi lại được ngay', async () => {
    process.env.JWT_SECRET ??= 'test-only';
    let deleted = null;
    const prisma = {
      account: { findUnique: async () => null },
      otpCode: { findFirst: async () => null, create: async () => ({ id: 55 }), deleteMany: async ({ where }) => { deleted = where.id; } },
    };
    const ctrl = new AuthController(prisma, {}, silent, { configured: true, send: async () => 'FAILED' }, {});
    await assert.rejects(() => ctrl.sendOtp({ email: 'x@example.com' }), status(503));
    assert.equal(deleted, 55);
  });
});

describe('Tiền', () => {
  const invoiceRow = { id: 1, visitId: 3, type: 'FINAL', status: 'PENDING', total: 650000, discount: 0, items: [] };

  it('thu tiền mặt bị từ chối khi hóa đơn đã khác số tiền lễ tân nhìn thấy', async () => {
    const tx = { $queryRawUnsafe: async () => [], invoice: { findUnique: async () => invoiceRow }, paymentTxn: { updateMany: async () => ({}), create: async () => ({}) } };
    const svc = new BillingService({ invoice: { findUnique: async () => ({ visitId: 3 }) }, $transaction: (fn) => fn(tx) }, silent);
    svc.markPaid = async () => ({ paid: { ok: true } });
    await assert.rejects(() => svc.payCash(user, 1, 150000), status(409));
    assert.deepEqual(await svc.payCash(user, 1, 650000), { ok: true });
    assert.deepEqual(await svc.payCash(user, 1), { ok: true });
  });

  it('giảm giá ghi nhật ký trước/sau, không ghi khi không đổi', async () => {
    const audit = auditSpy();
    const tx = {
      $queryRawUnsafe: async () => [],
      invoice: { findUnique: async () => ({ ...invoiceRow, discount: 10000 }), updateMany: async () => ({ count: 1 }), findUniqueOrThrow: async () => ({}) },
      paymentTxn: { updateMany: async () => ({}) },
    };
    const svc = new BillingService({ $transaction: (fn) => fn(tx) }, audit);
    await svc.setDiscount(user, 1, 50000);
    await svc.setDiscount(user, 1, 10000);
    assert.equal(audit.calls.length, 1);
    assert.equal(audit.calls[0][1], 'DISCOUNT');
    assert.equal(audit.calls[0][4].discount, 10000);
    assert.equal(audit.calls[0][5].discount, 50000);
  });

  it('giao dịch cần hoàn chỉ được xác nhận một lần và có nhật ký', async () => {
    const audit = auditSpy();
    let st = 'SUCCESS_NEEDS_REFUND';
    const prisma = {
      paymentTxn: {
        findUnique: async () => ({ id: 4, invoiceId: 1, txnRef: 'T', amount: 100 }),
        updateMany: async ({ where, data }) => (where.status === st ? ((st = data.status), { count: 1 }) : { count: 0 }),
      },
    };
    const svc = new BillingService(prisma, audit);
    await assert.rejects(() => svc.resolveNeedsRefund(user, 4, ' '), status(400));
    await svc.resolveNeedsRefund(user, 4, 'FT123');
    assert.equal(st, 'REFUNDED');
    await assert.rejects(() => svc.resolveNeedsRefund(user, 4, 'FT123'), status(400));
    assert.equal(audit.calls.length, 1);
  });

  it('IPN gửi lại sau khi đã hoàn không mở lại giao dịch', async () => {
    let updated = false;
    const row = { id: 1, invoiceId: 9, method: 'VNPAY', amount: 1000, status: 'REFUNDED', txnRef: 'R1', invoice: { visitId: 3 } };
    const tx = { $queryRawUnsafe: async () => [], paymentTxn: { findUnique: async () => row, update: async () => { updated = true; } }, invoice: { findUnique: async () => ({ status: 'PENDING', total: 1000, discount: 0 }) } };
    const ctrl = new PaymentsController({ paymentTxn: { findUnique: async () => row }, $transaction: (fn) => fn(tx) }, {}, silent, { emit() {} });
    const q = { vnp_TxnRef: 'R1', vnp_Amount: '100000', vnp_ResponseCode: '00', vnp_TransactionStatus: '00' };
    assert.equal((await ctrl.handleIpn({ ...q, vnp_SecureHash: sign(q) })).RspCode, '02');
    assert.equal(updated, false);
  });

  it('không tạo link VNPAY khi kho thiếu thuốc', async () => {
    let created = false;
    const tx = {
      $queryRawUnsafe: async () => [],
      invoice: { findUnique: async () => ({ ...invoiceRow, items: [{ kind: 'MEDICINE', refId: 1, quantity: 5 }] }) },
      prescription: { findUnique: async () => ({ id: 1, items: [{ id: 1, medicineId: 2 }] }) },
      medicine: { findUniqueOrThrow: async () => ({ name: 'A', unit: 'viên', reserved: 0, lots: [{ quantity: 4 }] }) },
      paymentTxn: { updateMany: async () => ({}), create: async () => { created = true; } },
    };
    const ctrl = new PaymentsController({ $transaction: (fn) => fn(tx) }, new BillingService({}, silent), silent, { emit() {} });
    await assert.rejects(() => ctrl.create(user, { invoiceId: 1 }, { protocol: 'http', get: () => 'x' }), /Không đủ tồn kho/);
    assert.equal(created, false);
  });

  it('"Đã thu hôm nay" lọc theo ngày thu, không theo ngày khám', async () => {
    let args;
    const ctrl = new ReceptionController({ invoice: { findMany: async (a) => { args = a; return []; } } }, {}, {}, {}, silent);
    await ctrl.invoices('PAID', '2026-12-21');
    assert.equal(args.where.visit, undefined);
    assert.equal(args.where.paidAt.gte.toISOString(), '2026-12-20T17:00:00.000Z');
    assert.equal(args.where.paidAt.lt.toISOString(), '2026-12-21T17:00:00.000Z');
    assert.ok(args.take > 200);
    await ctrl.invoices('PENDING', '2026-12-21');
    assert.equal(args.where.paidAt, undefined);
  });
});

describe('Hàng đợi và tiếp nhận', () => {
  it('lượt hôm trước vừa có kết quả CLS vẫn nằm trong hàng chờ', async () => {
    let args;
    await new QueueService({ visit: { findMany: async (a) => { args = a; return []; } } }).waitingFor(5, '2026-12-21');
    const old = args.where.OR.find((c) => c.date?.lt);
    assert.equal(old.startedAt.not, null);
    assert.equal(old.date.gte.toISOString().slice(0, 10), '2026-12-14');
    assert.deepEqual(args.orderBy[0], { date: 'desc' }); // hôm nay trước, không gọi nhầm người đã về
  });

  it('ca đang khám bỏ quên từ hôm trước hiện trên màn hình bác sĩ', async (t) => {
    mock.timers.enable({ apis: ['Date'], now: NOON });
    t.after(() => mock.timers.reset());
    let where;
    const ctrl = new DoctorController({ visit: { findMany: async (a) => { where = a.where; return []; } } }, { waitingFor: async () => [] }, {}, {}, silent);
    await ctrl.myQueue({ staffId: 5 }, '2026-12-21');
    assert.ok(where.OR.some((c) => c.status === 'IN_EXAM' && c.date.lt));
  });

  const shifts = [
    { staffId: 1, roomId: 101, startTime: '07:30', endTime: '11:30', staff: { fullName: 'Sáng' }, room: { code: '101' } },
    { staffId: 2, roomId: 102, startTime: '07:30', endTime: '11:30', staff: { fullName: 'Cả ngày' }, room: { code: '102' } },
    { staffId: 2, roomId: 102, startTime: '13:30', endTime: '17:00', staff: { fullName: 'Cả ngày' }, room: { code: '102' } },
  ];

  it('buổi chiều không gợi ý bác sĩ đã hết ca sáng dù 0 người chờ', async (t) => {
    mock.timers.enable({ apis: ['Date'], now: NOON });
    t.after(() => mock.timers.reset());
    const prisma = { workSchedule: { findMany: async () => shifts }, visit: { count: async ({ where }) => (where.doctorId === 1 ? 0 : 3) } };
    const list = await new ReceptionController(prisma, {}, {}, {}, silent).suggest('1');
    assert.equal(list[0].doctorId, 2);
    assert.equal(list[0].shift, '13:30–17:00');
    assert.equal(list[1].ended, true);
  });

  it('không tiếp nhận lịch hẹn khi bệnh nhân đang có lượt mở với cùng bác sĩ', async (t) => {
    mock.timers.enable({ apis: ['Date'], now: NOON });
    t.after(() => mock.timers.reset());
    let created = false;
    const tx = { $queryRawUnsafe: async () => [], appointment: { updateMany: async () => ({ count: 1 }) }, visit: { findFirst: async () => ({ queueNo: 3 }), create: async () => { created = true; } } };
    const prisma = {
      appointment: { findUnique: async () => ({ id: 1, status: 'BOOKED', date: DAY, slot: '14:00', doctorId: 1, patientId: 2 }) },
      staff: { findUnique: async () => ({ active: true, doctorType: 'EXAM', account: { status: 'ACTIVE' } }) },
      room: { findUnique: async () => ({ type: 'EXAM', status: 'ACTIVE' }) },
      $transaction: (fn) => fn(tx),
    };
    await assert.rejects(() => new ReceptionController(prisma, {}, {}, {}, silent).checkIn(user, 1, { roomId: 5 }), status(400));
    assert.equal(created, false);
  });

  it('khách trực tiếp buổi chiều vào phòng của ca chiều', async (t) => {
    mock.timers.enable({ apis: ['Date'], now: NOON });
    t.after(() => mock.timers.reset());
    const sch = [{ roomId: 201, startTime: '07:30', endTime: '11:30' }, { roomId: 202, startTime: '13:30', endTime: '17:00' }];
    const ctrl = new ReceptionController({ workSchedule: { findMany: async () => sch } }, {}, {}, {}, silent);
    assert.equal(await ctrl.roomForToday(1), 202);
    assert.equal(await ctrl.roomForToday(1, '08:00'), 201);
  });

  it('đổi bác sĩ trong cùng phòng giữ nguyên số thứ tự', async () => {
    const tx = { $queryRawUnsafe: async () => [], visit: { findUnique: async () => ({ id: 1, roomId: 101, doctorId: 1, queueNo: 4, status: 'WAITING', date: DAY }), update: async ({ data }) => data } };
    const prisma = {
      room: { findUnique: async () => ({ type: 'EXAM', status: 'ACTIVE' }) },
      staff: { findUnique: async () => ({ active: true, doctorType: 'EXAM', account: { status: 'ACTIVE' } }) },
      $transaction: (fn) => fn(tx),
    };
    const ctrl = new ReceptionController(prisma, {}, { nextQueueNo: async () => 9 }, {}, silent);
    assert.equal((await ctrl.changeRoom(user, 1, { roomId: 101, doctorId: 2 })).queueNo, 4);
    assert.equal((await ctrl.changeRoom(user, 1, { roomId: 102, doctorId: 2 })).queueNo, 9);
  });
});

describe('Hồ sơ', () => {
  it('CCCD không giải mã được không ghi đè bản mã gốc', () => {
    assert.equal('nationalId' in patientData({ nationalId: '[không giải mã được]' }), false);
    assert.match(patientData({ nationalId: '001200000001' }).nationalId, /^enc:v1:/);
  });

  it('sửa quan hệ của người thân được lưu; hồ sơ chính chủ không nhận quan hệ', async () => {
    let data;
    const make = (relation) => new PatientController({ patient: { update: async (a) => (data = a.data) } }, { assertOwnsPatient: async () => ({ relation }) }, {}, silent);
    await make('Con').updateProfile(user, 1, { relation: 'Mẹ' });
    assert.equal(data.relation, 'Mẹ');
    await make(null).updateProfile(user, 1, { relation: 'Mẹ' });
    assert.equal('relation' in data, false);
  });
});

describe('Hạ tầng', () => {
  it('DATABASE_URL có tên instance giữ dấu gạch chéo ngược, giống Prisma CLI', () => {
    for (const parse of [parseEnvContent, parseEnvCjs]) {
      assert.equal(parse('U="sqlserver://localhost\\SQLEXPRESS;x=1"').U, 'sqlserver://localhost\\SQLEXPRESS;x=1');
    }
  });

  it('deadlock trong câu lệnh raw (P2010/1205) và hết giờ transaction (P2028) trả 409', () => {
    const { Prisma } = require('@prisma/client');
    const run = (code, meta) => {
      let http;
      const res = { status: (c) => { http = c; return res; }, json: () => res };
      new PrismaExceptionFilter().catch(new Prisma.PrismaClientKnownRequestError('x', { code, clientVersion: '6', meta }), { switchToHttp: () => ({ getResponse: () => res }) });
      return http;
    };
    assert.equal(run('P2010', { code: '1205' }), 409);
    assert.equal(run('P2028'), 409);
    assert.equal(run('P2010', { code: '208' }), 500);
  });

  it('dữ liệu cũ vi phạm CHECK không làm máy chủ dừng khởi động', async () => {
    let seen = 0;
    await ensureDbConstraints({
      $queryRawUnsafe: async () => [],
      $executeRawUnsafe: async (sql) => { if (/ADD CONSTRAINT/.test(sql)) { seen++; throw new Error('conflicted with the CHECK constraint'); } },
    });
    assert.equal(seen, 4);
  });
});

describe('Rà soát 21/12: cảnh báo thuốc và tiếp nhận', () => {
  const med = (name) => ({ id: 1, name, activeIngredient: name, active: true, reserved: 0, price: 1000, unit: 'viên', dosesPerUnit: 1, lots: [{ quantity: 99 }] });
  const warningsOf = async (drug, allergies, visits = []) => {
    const prisma = {
      visit: { findUnique: async () => ({ id: 1, doctorId: 5, patientId: 2, status: 'IN_EXAM', record: { icd10: 'J00' }, patient: { allergies } }), findMany: async () => visits },
      medicine: { findMany: async () => [med(drug)] },
      $transaction: async () => ({ id: 9 }),
    };
    try {
      return (await new DoctorController(prisma, {}, {}, {}, silent).prescribe({ staffId: 5 }, 1, { items: [{ medicineId: 1, dosePerTime: 1, timesPerDay: 1, days: 1 }] })).warnings;
    } catch (e) {
      return e.getResponse().warnings;
    }
  };

  it('dị ứng theo nhóm: Penicillin chặn Amoxicillin, Aspirin chặn Ibuprofen; thuốc ngoài nhóm không bị báo nhầm', async () => {
    assert.match((await warningsOf('Amoxicillin', 'Penicillin'))[0].message, /cùng nhóm Penicillin/);
    assert.equal((await warningsOf('Amoxicillin', 'thuốc penicilin')).length, 1);
    assert.match((await warningsOf('Ibuprofen', 'Aspirin'))[0].message, /cùng nhóm/);
    assert.equal((await warningsOf('Paracetamol', 'Penicillin, Aspirin')).length, 0);
    assert.equal((await warningsOf('Azithromycin', 'Penicillin')).length, 0);
    assert.equal((await warningsOf('Amoxicillin', 'Hải sản')).length, 0);
    assert.equal((await warningsOf('Amoxicillin', null)).length, 0);
  });

  it('thuốc vừa kê ở lượt chờ thu tiền hoặc chờ phát vẫn tính là đang dùng', async () => {
    const past = (s, days = 7) => [{ id: 3, status: s, prescription: { createdAt: new Date(Date.now() - 86400_000), items: [{ days, medicine: { name: 'Hapacol', activeIngredient: 'Paracetamol' } }] } }];
    for (const s of ['AWAITING_PAYMENT', 'AWAITING_DISPENSE', 'COMPLETED']) assert.equal((await warningsOf('Paracetamol', null, past(s))).length, 1, s);
    assert.equal((await warningsOf('Paracetamol', null, past('IN_EXAM'))).length, 0);
    assert.equal((await warningsOf('Paracetamol', null, past('COMPLETED', 1))).length, 0);
  });

  it('khách vãng lai đã có lịch hẹn hôm nay với chính bác sĩ đó: báo tiếp nhận từ lịch hẹn', async () => {
    const run = (booked) => {
      const tx = {
        $queryRawUnsafe: async () => [], $executeRawUnsafe: async () => 0, $queryRaw: async () => [], $executeRaw: async () => 0,
        visit: { findFirst: async () => null, create: async () => ({ id: 1, queueNo: 1, priority: 3, patient: { code: 'BN1', fullName: 'A' }, room: { code: 'P1' } }) },
        appointment: { findFirst: async (a) => { assert.equal(a.where.doctorId, 5); assert.equal(a.where.status, 'BOOKED'); return booked; } },
      };
      const prisma = {
        staff: { findUnique: async () => ({ active: true, doctorType: 'EXAM', account: { status: 'ACTIVE' } }) },
        room: { findUnique: async () => ({ type: 'EXAM', status: 'ACTIVE' }) },
        patient: { findUnique: async () => ({ id: 2 }) },
        $transaction: async (f) => f(tx),
      };
      return new ReceptionController(prisma, {}, { nextQueueNo: async () => 1 }, {}, silent).walkIn(user, { patientId: 2, doctorId: 5, roomId: 1 });
    };
    await assert.rejects(() => run({ slot: '15:00' }), (e) => status(400)(e) && /15:00/.test(e.message));
    assert.equal((await run(null)).id, 1);
  });
});
