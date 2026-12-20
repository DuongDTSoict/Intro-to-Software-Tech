import { BadRequestException, Body, Controller, Get, NotFoundException, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import * as crypto from 'crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { InvoiceStatus, Role } from '../common/constants';
import { RealtimeGateway } from '../common/realtime';
import { toInt } from '../common/util';
import { BillingService } from './billing.service';
import { clientIp } from '../common/request-context';

/**
 * Thanh toán VNPAY (sandbox), theo tài liệu "Tích hợp VNPAY" của đặc tả:
 *  - Đường dẫn thanh toán ký HMAC-SHA512, hết hạn sau 15 phút.
 *  - Kết quả chỉ được ghi nhận qua IPN (máy chủ VNPAY gọi máy chủ phòng khám), sau 4 bước kiểm tra:
 *    chữ ký (97), đơn tồn tại (01), số tiền (04), trạng thái đơn (02).
 *  - IPN có thể đến nhiều lần: xử lý theo txnRef, chỉ ghi nhận lần đầu (idempotent).
 *  - Trang ReturnUrl chỉ hiển thị kết quả, không đổi trạng thái hóa đơn.
 * Khi chưa cấu hình VNPAY_TMN_CODE, hệ thống dùng cổng giả lập nội bộ (cùng cách ký, cùng IPN).
 */
const VNPAY_URL = () => process.env.VNPAY_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
const isMock = () => !process.env.VNPAY_TMN_CODE;
const tmnCode = () => process.env.VNPAY_TMN_CODE || 'MOCKTMN1';
// Khóa giả lập ngẫu nhiên theo tiến trình (không suy từ JWT_SECRET để tránh lộ khóa ký IPN khi JWT_SECRET còn là giá trị mẫu).
const MOCK_HASH_SECRET = crypto.randomBytes(32).toString('hex').toUpperCase();
const hashSecret = () => process.env.VNPAY_HASH_SECRET || MOCK_HASH_SECRET;
const EXPIRE_MINUTES = 15;

/** yyyyMMddHHmmss theo giờ Việt Nam (GMT+7), như VNPAY yêu cầu. */
function vnTime(d: Date) {
  const t = new Date(d.getTime() + 7 * 3600_000);
  const p = (n: number) => String(n).padStart(2, '0');
  return `${t.getUTCFullYear()}${p(t.getUTCMonth() + 1)}${p(t.getUTCDate())}${p(t.getUTCHours())}${p(t.getUTCMinutes())}${p(t.getUTCSeconds())}`;
}

const enc = (v: string) => encodeURIComponent(v).replace(/%20/g, '+');

/** Chuỗi ký: sắp xếp khóa, mã hóa giá trị, nối key=value bằng '&' (như mã mẫu Node.js của VNPAY). */
export function signData(params: Record<string, string>) {
  return Object.keys(params)
    .filter((k) => params[k] !== undefined && params[k] !== null && params[k] !== '')
    .sort()
    .map((k) => `${k}=${enc(String(params[k]))}`)
    .join('&');
}

export function sign(params: Record<string, string>, secret = hashSecret()) {
  return crypto.createHmac('sha512', secret).update(Buffer.from(signData(params), 'utf-8')).digest('hex');
}

/** Chuỗi truy vấn có chữ ký: tham số (không gồm hash) + vnp_SecureHash. */
function toQuery(signed: Record<string, string>) {
  const { vnp_SecureHash, ...rest } = signed;
  return `${signData(rest)}&vnp_SecureHash=${vnp_SecureHash}`;
}

function verify(query: Record<string, any>) {
  const params: Record<string, string> = {};
  for (const [k, v] of Object.entries(query)) if (k.startsWith('vnp_') && k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType') params[k] = String(v);
  const givenBuf = Buffer.from(String(query.vnp_SecureHash ?? '').toLowerCase(), 'utf8');
  const expectedBuf = Buffer.from(sign(params), 'utf8');
  return givenBuf.length === expectedBuf.length && crypto.timingSafeEqual(givenBuf, expectedBuf);
}

@ApiTags('payments')
@Controller('payments/vnpay')
export class PaymentsController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly billing: BillingService,
    private readonly audit: AuditService,
    private readonly realtime: RealtimeGateway,
  ) {}

  @Get('config')
  @Roles(Role.RECEPTIONIST, Role.ADMIN)
  config() {
    return { mock: isMock(), url: isMock() ? '/vnpay-mock' : VNPAY_URL(), expireMinutes: EXPIRE_MINUTES };
  }

  /** LT6: tạo đường dẫn thanh toán VNPAY cho một hóa đơn đang chờ thu. */
  @Post('create')
  @Roles(Role.RECEPTIONIST, Role.ADMIN)
  async create(@CurrentUser() user: AuthUser, @Body() body: { invoiceId: number; bankCode?: string }, @Req() req: Request) {
    const invoiceId = toInt(body.invoiceId, 'invoiceId');
    const inv = await this.prisma.invoice.findUnique({ where: { id: invoiceId } });
    if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
    if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn không còn chờ thu');
    const amount = inv.total - inv.discount;
    if (amount <= 0) throw new BadRequestException('Hóa đơn 0đ, hãy thu tiền mặt');

    // Đường dẫn cũ còn chờ của hóa đơn này coi như bỏ: chỉ một đường dẫn có hiệu lực.
    await this.prisma.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });

    const now = new Date();
    const expiresAt = new Date(now.getTime() + EXPIRE_MINUTES * 60_000);
    const txnRef = `${invoiceId}${vnTime(now).slice(2)}${crypto.randomInt(10, 99)}`;
    await this.prisma.paymentTxn.create({ data: { invoiceId, type: 'PAY', method: 'VNPAY', txnRef, amount, status: 'PENDING', expiresAt } });

    const base = process.env.PUBLIC_URL || `${req.protocol}://${req.get('host')}`;
    const ip = clientIp(req) || '127.0.0.1';
    const params: Record<string, string> = {
      vnp_Version: '2.1.0',
      vnp_Command: 'pay',
      vnp_TmnCode: tmnCode(),
      vnp_Amount: String(amount * 100),
      vnp_CurrCode: 'VND',
      vnp_TxnRef: txnRef,
      vnp_OrderInfo: `Thanh toan hoa don ${invoiceId}`,
      vnp_OrderType: 'other',
      vnp_Locale: 'vn',
      vnp_ReturnUrl: `${base}/api/payments/vnpay/return`,
      vnp_IpAddr: ip === '::1' ? '127.0.0.1' : ip,
      vnp_CreateDate: vnTime(now),
      vnp_ExpireDate: vnTime(expiresAt),
    };
    if (body.bankCode) params.vnp_BankCode = body.bankCode;
    const query = `${signData(params)}&vnp_SecureHash=${sign(params)}`;
    const url = isMock() ? `${base}/vnpay-mock?${query}` : `${VNPAY_URL()}?${query}`;
    await this.audit.log(user, 'VNPAY_CREATE', 'Invoice', invoiceId, null, { txnRef, amount });
    return { url, txnRef, amount, expiresAt, mock: isMock() };
  }

  /** IPN: VNPAY gọi về (GET). Đây là nơi duy nhất ghi nhận kết quả thanh toán online. */
  @Public()
  @Get('ipn')
  async ipn(@Query() query: Record<string, string>) {
    return this.handleIpn(query);
  }

  async handleIpn(query: Record<string, string>) {
    if (!verify(query)) return { RspCode: '97', Message: 'Invalid signature' };
    const txn = await this.prisma.paymentTxn.findUnique({ where: { txnRef: String(query.vnp_TxnRef ?? '') }, include: { invoice: true } });
    if (!txn || txn.method !== 'VNPAY') return { RspCode: '01', Message: 'Order not found' };
    // Đã xử lý hoặc đã hết hạn / bị thay thế bởi đường dẫn mới: không ghi nhận thanh toán.
    if (txn.status !== 'PENDING') return { RspCode: '02', Message: 'Order already confirmed' };
    const currentAmount = txn.invoice.total - txn.invoice.discount;
    if (Number(query.vnp_Amount) !== txn.amount * 100 || txn.amount !== currentAmount) {
      return { RspCode: '04', Message: 'Invalid amount' };
    }

    const ok = query.vnp_ResponseCode === '00' && query.vnp_TransactionStatus === '00';
    const extra = { responseCode: String(query.vnp_ResponseCode ?? ''), bankCode: query.vnp_BankCode || null, gatewayTxnNo: query.vnp_TransactionNo || null };

    if (!ok) {
      await this.prisma.paymentTxn.updateMany({ where: { id: txn.id, status: 'PENDING' }, data: { ...extra, status: 'FAILED' } });
      this.realtime.emit(['billing']);
      return { RspCode: '00', Message: 'Confirm Success' };
    }

    const outcome = await this.prisma.$transaction(async (tx): Promise<'PAID' | 'ALREADY_CONFIRMED' | 'NEEDS_REFUND'> => {
      const claimed = await tx.paymentTxn.updateMany({ where: { id: txn.id, status: 'PENDING' }, data: { ...extra, status: 'SUCCESS' } });
      if (claimed.count === 0) return 'ALREADY_CONFIRMED';
      const freshInv = await tx.invoice.findUnique({ where: { id: txn.invoiceId } });
      if (!freshInv || freshInv.status !== InvoiceStatus.PENDING || freshInv.total - freshInv.discount !== txn.amount) {
        // Khách đã trả cách khác hoặc hóa đơn vừa thay đổi số tiền trong lúc chờ: ghi nhận để đối soát hoàn tiền.
        await tx.paymentTxn.update({ where: { id: txn.id }, data: { status: 'SUCCESS_NEEDS_REFUND' } });
        return 'NEEDS_REFUND';
      }
      await tx.paymentTxn.updateMany({ where: { invoiceId: txn.invoiceId, method: 'VNPAY', status: 'PENDING', id: { not: txn.id } }, data: { status: 'EXPIRED' } });
      await this.billing.markPaid(tx, txn.invoiceId);
      return 'PAID';
    });

    if (outcome === 'ALREADY_CONFIRMED') return { RspCode: '02', Message: 'Order already confirmed' };
    if (outcome === 'NEEDS_REFUND') {
      await this.audit.log(undefined, 'VNPAY_NEEDS_REFUND', 'Invoice', txn.invoiceId, undefined, { txnRef: txn.txnRef, amount: txn.amount });
      this.realtime.emit(['billing']);
      return { RspCode: '02', Message: 'Order already confirmed' };
    }
    await this.audit.log(undefined, 'VNPAY_PAID', 'Invoice', txn.invoiceId, { status: 'PENDING' }, { status: 'PAID', txnRef: txn.txnRef, amount: txn.amount });
    this.realtime.emit(['billing', 'queue', 'pharmacy', 'lab']);
    return { RspCode: '00', Message: 'Confirm Success' };
  }

  /** ReturnUrl: chỉ kiểm tra chữ ký rồi chuyển sang trang kết quả. Không đổi trạng thái hóa đơn. */
  @Public()
  @Get('return')
  async ret(@Query() query: Record<string, string>, @Res() res: Response) {
    const valid = verify(query);
    const txn = valid ? await this.prisma.paymentTxn.findUnique({ where: { txnRef: String(query.vnp_TxnRef ?? '') }, include: { invoice: true } }) : null;
    const p = new URLSearchParams({
      valid: valid ? '1' : '0',
      code: String(query.vnp_ResponseCode ?? ''),
      ref: String(query.vnp_TxnRef ?? ''),
      amount: String(Number(query.vnp_Amount ?? 0) / 100),
      invoice: txn ? String(txn.invoiceId) : '',
      paid: txn?.invoice.status === InvoiceStatus.PAID ? '1' : '0',
    });
    res.redirect(`/thanh-toan/ket-qua?${p.toString()}`);
  }

  /** Tra cứu trạng thái giao dịch, cho màn hình chờ của lễ tân. */
  @Get('status')
  @Roles(Role.RECEPTIONIST, Role.ADMIN)
  async status(@Query('txnRef') txnRef: string) {
    const txn = await this.prisma.paymentTxn.findUnique({ where: { txnRef: String(txnRef ?? '') }, include: { invoice: { select: { status: true } } } });
    if (!txn) throw new NotFoundException('Không tìm thấy giao dịch');
    return { status: txn.status, invoiceStatus: txn.invoice.status, expiresAt: txn.expiresAt };
  }

  /**
   * Cổng giả lập (chỉ khi chưa cấu hình VNPAY thật): trang /vnpay-mock gửi lựa chọn của người dùng tới đây.
   * Máy chủ kiểm tra chữ ký đường dẫn, dựng tham số IPN có ký như VNPAY rồi gọi đúng hàm xử lý IPN.
   */
  @Public()
  @Post('mock-pay')
  async mockPay(@Body() body: { query: string; success: boolean; bankCode?: string }) {
    if (!isMock()) throw new BadRequestException('Cổng giả lập đã tắt vì đang dùng VNPAY thật');
    const q = Object.fromEntries(new URLSearchParams(body.query ?? '')) as Record<string, string>;
    if (!verify(q)) throw new BadRequestException('Đường dẫn thanh toán không hợp lệ (sai chữ ký)');
    const now = new Date();
    if (q.vnp_ExpireDate && q.vnp_ExpireDate < vnTime(now)) {
      const back: Record<string, string> = this.result(q, '11', '02', body.bankCode);
      await this.handleIpn(back);
      return { returnUrl: `${q.vnp_ReturnUrl}?${toQuery(back)}`, expired: true };
    }
    const r = this.result(q, body.success ? '00' : '24', body.success ? '00' : '02', body.bankCode);
    const ipn = await this.handleIpn(r);
    return { returnUrl: `${q.vnp_ReturnUrl}?${toQuery(r)}`, ipn };
  }

  private result(q: Record<string, string>, code: string, status: string, bankCode?: string) {
    const r: Record<string, string> = {
      vnp_TmnCode: q.vnp_TmnCode,
      vnp_Amount: q.vnp_Amount,
      vnp_BankCode: bankCode || 'NCB',
      vnp_CardType: 'ATM',
      vnp_OrderInfo: q.vnp_OrderInfo,
      vnp_PayDate: vnTime(new Date()),
      vnp_ResponseCode: code,
      vnp_TransactionNo: String(14000000 + crypto.randomInt(0, 999999)),
      vnp_TransactionStatus: status,
      vnp_TxnRef: q.vnp_TxnRef,
    };
    r.vnp_SecureHash = sign(r);
    return r;
  }
}
