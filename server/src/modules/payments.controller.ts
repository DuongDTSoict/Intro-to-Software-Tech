import { BadRequestException, Body, Controller, Get, NotFoundException, Post, Query, Req, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import * as crypto from 'crypto';
import type { Request, Response } from 'express';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Public, Roles } from '../common/auth';
import { InvoiceStatus, Role } from '../common/constants';
import { lockRow } from '../common/db-locks';
import { RealtimeGateway } from '../common/realtime';
import { posInt } from '../common/util';
import { BillingService } from './billing.service';
import { clientIp } from '../common/request-context';

/**
 * Thanh toán VNPAY (sandbox), theo tài liệu "Tích hợp VNPAY" của đặc tả:
 *  - Đường dẫn thanh toán ký HMAC-SHA512, hết hạn sau 15 phút.
 *  - Kết quả chỉ được ghi nhận qua IPN (máy chủ VNPAY gọi máy chủ phòng khám), sau 4 bước kiểm tra:
 *    chữ ký (97), đơn tồn tại (01), số tiền (04), trạng thái đơn (02).
 *  - Giao dịch EXPIRED/đổi tiền mà khách vẫn chuyển thành công sẽ được ghi SUCCESS_NEEDS_REFUND + AuditLog để đối soát hoàn tiền.
 *  - Trang ReturnUrl chỉ hiển thị kết quả, không đổi trạng thái hóa đơn.
 */
const VNPAY_URL = () => process.env.VNPAY_URL || 'https://sandbox.vnpayment.vn/paymentv2/vpcpay.html';
const isMock = () => !process.env.VNPAY_TMN_CODE;
const tmnCode = () => process.env.VNPAY_TMN_CODE || 'MOCKTMN1';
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
  for (const [k, v] of Object.entries(query)) {
    if (k.startsWith('vnp_') && k !== 'vnp_SecureHash' && k !== 'vnp_SecureHashType') params[k] = String(v);
  }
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

  /** LT6: tạo đường dẫn thanh toán VNPAY cho một hóa đơn đang chờ thu (bọc trong transaction khóa Invoice). */
  @Post('create')
  @Roles(Role.RECEPTIONIST, Role.ADMIN)
  async create(@CurrentUser() user: AuthUser, @Body() body: { invoiceId: number; bankCode?: string }, @Req() req: Request) {
    const invoiceId = posInt(body?.invoiceId, 'invoiceId');
    const now = new Date();
    const expiresAt = new Date(now.getTime() + EXPIRE_MINUTES * 60_000);
    const { txnRef, amount } = await this.prisma.$transaction(async (tx) => {
      await lockRow(tx, 'Invoice', invoiceId);
      const inv = await tx.invoice.findUnique({ where: { id: invoiceId }, include: { items: true } });
      if (!inv) throw new NotFoundException('Không tìm thấy hóa đơn');
      if (inv.status !== InvoiceStatus.PENDING) throw new BadRequestException('Hóa đơn không còn chờ thu');
      const net = inv.total - inv.discount;
      if (net <= 0) throw new BadRequestException('Hóa đơn 0đ, hãy thu tiền mặt');
      // Thiếu thuốc thì chặn ngay, không để khách chuyển tiền xong mới phải hoàn.
      const { shortage } = await this.billing.checkStock(tx, inv);
      if (shortage) throw new BadRequestException(shortage);
      // Đường dẫn cũ còn chờ của hóa đơn này coi như bỏ: chỉ một đường dẫn có hiệu lực.
      await tx.paymentTxn.updateMany({ where: { invoiceId, method: 'VNPAY', status: 'PENDING' }, data: { status: 'EXPIRED' } });
      const ref = `${invoiceId}${vnTime(now).slice(2)}${crypto.randomInt(1000, 9999)}`;
      await tx.paymentTxn.create({ data: { invoiceId, type: 'PAY', method: 'VNPAY', txnRef: ref, amount: net, status: 'PENDING', expiresAt } });
      return { txnRef: ref, amount: net };
    });

    const base = process.env.PUBLIC_URL?.replace(/\/$/, '') || `${req.protocol}://${req.get('host')}`;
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
    if (body?.bankCode && typeof body.bankCode === 'string') params.vnp_BankCode = body.bankCode.trim();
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
    const txnRef = String(query.vnp_TxnRef ?? '');
    const txn = await this.prisma.paymentTxn.findUnique({ where: { txnRef }, include: { invoice: true } });
    if (!txn || txn.method !== 'VNPAY') return { RspCode: '01', Message: 'Order not found' };
    if (Number(query.vnp_Amount) !== txn.amount * 100) return { RspCode: '04', Message: 'Invalid amount' };

    const ok = query.vnp_ResponseCode === '00' && query.vnp_TransactionStatus === '00';
    const extra = {
      responseCode: String(query.vnp_ResponseCode ?? ''),
      bankCode: query.vnp_BankCode || null,
      gatewayTxnNo: query.vnp_TransactionNo || null,
    };

    const outcome = await this.prisma.$transaction(async (tx): Promise<'PAID' | 'FAILED' | 'ALREADY_CONFIRMED' | 'NEEDS_REFUND'> => {
      // Thứ tự khóa toàn cục Visit -> Invoice (đồng bộ với cancelLabInvoice/refund, tránh deadlock).
      await lockRow(tx, 'Visit', txn.invoice.visitId);
      await lockRow(tx, 'Invoice', txn.invoiceId);
      const curTxn = await tx.paymentTxn.findUnique({ where: { id: txn.id } });
      if (!curTxn) return 'ALREADY_CONFIRMED';
      if (['SUCCESS', 'SUCCESS_NEEDS_REFUND', 'REFUNDED'].includes(curTxn.status)) return 'ALREADY_CONFIRMED';

      if (!ok) {
        if (curTxn.status !== 'PENDING') return 'ALREADY_CONFIRMED';
        await tx.paymentTxn.update({ where: { id: txn.id }, data: { ...extra, status: 'FAILED' } });
        return 'FAILED';
      }

      const freshInv = await tx.invoice.findUnique({ where: { id: txn.invoiceId } });
      // Nếu giao dịch đã EXPIRED/FAILED hoặc hóa đơn đã thu/đổi số tiền: ghi nhận SUCCESS_NEEDS_REFUND để đối soát hoàn tiền.
      if (
        curTxn.status !== 'PENDING' ||
        !freshInv ||
        freshInv.status !== InvoiceStatus.PENDING ||
        freshInv.total - freshInv.discount !== curTxn.amount
      ) {
        await tx.paymentTxn.update({ where: { id: txn.id }, data: { ...extra, status: 'SUCCESS_NEEDS_REFUND' } });
        return 'NEEDS_REFUND';
      }

      const res = await this.billing.markPaid(tx, txn.invoiceId, undefined, { allowNeedsRefund: true });
      if (res.insufficientStock) {
        await tx.paymentTxn.update({ where: { id: txn.id }, data: { ...extra, status: 'SUCCESS_NEEDS_REFUND' } });
        return 'NEEDS_REFUND';
      }
      await tx.paymentTxn.update({ where: { id: txn.id }, data: { ...extra, status: 'SUCCESS' } });
      await tx.paymentTxn.updateMany({ where: { invoiceId: txn.invoiceId, method: 'VNPAY', status: 'PENDING', id: { not: txn.id } }, data: { status: 'EXPIRED' } });
      return 'PAID';
    });

    if (outcome === 'FAILED') {
      this.realtime.emit(['billing']);
      return { RspCode: '00', Message: 'Confirm Success' };
    }
    if (outcome === 'ALREADY_CONFIRMED') return { RspCode: '02', Message: 'Order already confirmed' };
    if (outcome === 'NEEDS_REFUND') {
      await this.audit.log(undefined, 'VNPAY_NEEDS_REFUND', 'Invoice', txn.invoiceId, { status: txn.status }, { txnRef: txn.txnRef, amount: txn.amount, gatewayTxnNo: extra.gatewayTxnNo, bankCode: extra.bankCode });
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
      refund: txn?.status === 'SUCCESS_NEEDS_REFUND' ? '1' : '0', // đã trừ tiền nhưng không khớp hóa đơn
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
    const q = Object.fromEntries(new URLSearchParams(typeof body?.query === 'string' ? body.query : '')) as Record<string, string>;
    if (!verify(q)) throw new BadRequestException('Đường dẫn thanh toán không hợp lệ (sai chữ ký)');
    const now = new Date();
    const baseReturn = String(q.vnp_ReturnUrl ?? '/api/payments/vnpay/return');
    if (q.vnp_ExpireDate && q.vnp_ExpireDate < vnTime(now)) {
      const back: Record<string, string> = this.result(q, '11', '02', body?.bankCode);
      await this.handleIpn(back);
      return { returnUrl: `${baseReturn}?${toQuery(back)}`, expired: true };
    }
    const r = this.result(q, body?.success ? '00' : '24', body?.success ? '00' : '02', body?.bankCode);
    const ipn = await this.handleIpn(r);
    return { returnUrl: `${baseReturn}?${toQuery(r)}`, ipn };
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
