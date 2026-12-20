import { BadRequestException, Body, Controller, Get, Post, Req, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { MailService, mailLayout } from '../common/mail.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Public } from '../common/auth';
import { Role, RoleName, Rules } from '../common/constants';
import { dateOnly, required } from '../common/util';
import { clientIp } from '../common/request-context';

export async function nextPatientCode(prisma: PrismaService, offset = 0): Promise<string> {
  const last = await prisma.patient.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
  return `BN${String((last?.id ?? 0) + 1 + offset).padStart(6, '0')}`;
}

/** Chống trùng mã BNxxxxxx khi nhiều request tạo hồ sơ đồng thời (retry khi gặp P2002). */
export async function createPatientWithCode<T>(prisma: PrismaService, createFn: (code: string) => Promise<T>): Promise<T> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = await nextPatientCode(prisma, attempt);
    try {
      return await createFn(code);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002' && attempt < 4) continue;
      throw e;
    }
  }
  throw new BadRequestException('Không cấp được mã hồ sơ bệnh nhân, vui lòng thử lại');
}

const pwdSig = (passwordHash: string) => crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);

/** Mã của lần chạy máy chủ hiện tại: đổi mỗi lần khởi động, giao diện so mã này để bỏ phiên đăng nhập của lần chạy trước. */
const BOOT_ID = crypto.randomUUID();

@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
  ) {}

  private otpHash(email: string, code: string) {
    return crypto.createHmac('sha256', process.env.JWT_SECRET ?? 'otp').update(`${email}:${code}`).digest('hex');
  }

  @Public()
  @Get('boot')
  boot() {
    return { bootId: BOOT_ID };
  }

  /** BN1: gửi mã xác thực một lần (6 số, hết hạn sau 10 phút) tới email đăng ký. */
  @Public()
  @Post('otp')
  async sendOtp(@Body() body: { email: string }) {
    const email = required(body.email, 'Nhập email').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Email không hợp lệ');
    if (await this.prisma.account.findUnique({ where: { email } })) throw new BadRequestException('Email đã được đăng ký');
    const recent = await this.prisma.otpCode.findFirst({ where: { email, createdAt: { gt: new Date(Date.now() - 60_000) } } });
    if (recent) throw new BadRequestException('Vui lòng đợi 60 giây trước khi gửi lại mã');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    await this.prisma.otpCode.create({ data: { email, codeHash: this.otpHash(email, code), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    await this.mail.send(
      'OTP',
      email,
      `Mã xác thực đăng ký: ${code}`,
      mailLayout('Mã xác thực đăng ký tài khoản', `<p>Mã của bạn là</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#0f766e">${code}</p><p>Mã có hiệu lực trong 10 phút. Không chia sẻ mã này cho bất kỳ ai.</p>`),
    );
    // Khi chưa cấu hình SMTP (môi trường học tập), trả mã về để thử được luồng đăng ký.
    return { sent: true, devCode: this.mail.configured ? undefined : code };
  }

  private async verifyOtp(email: string, code: string) {
    const otp = await this.prisma.otpCode.findFirst({ where: { email, usedAt: null }, orderBy: { id: 'desc' } });
    if (!otp || otp.expiresAt < new Date()) throw new BadRequestException('Mã xác thực đã hết hạn, vui lòng gửi lại');
    if (otp.attempts >= 5) throw new BadRequestException('Nhập sai quá 5 lần, vui lòng gửi lại mã');
    if (otp.codeHash !== this.otpHash(email, (code ?? '').trim())) {
      await this.prisma.otpCode.update({ where: { id: otp.id }, data: { attempts: { increment: 1 } } });
      throw new BadRequestException('Mã xác thực không đúng');
    }
    // Chiếm quyền dùng OTP nguyên tử: chống 2 request dùng song song cùng 1 mã.
    const claimed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, usedAt: null, attempts: { lt: 5 } },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new BadRequestException('Mã xác thực đã được sử dụng, vui lòng gửi lại');
  }

  private async issueTokens(accountId: number) {
    const acc = await this.prisma.account.findUniqueOrThrow({
      where: { id: accountId },
      include: { staff: true, patients: { where: { relation: null }, take: 1 } },
    });
    const user: AuthUser = {
      accountId: acc.id,
      role: acc.role as RoleName,
      email: acc.email,
      staffId: acc.staff?.id,
      doctorType: acc.staff?.doctorType,
      name: acc.staff?.fullName ?? acc.patients[0]?.fullName ?? acc.email,
    };
    // Nhân viên: phiên ngắn hơn (tự đăng xuất sau 30 phút không thao tác, xử lý thêm ở giao diện).
    const accessTtl = acc.role === Role.PATIENT ? '2h' : '30m';
    return {
      user,
      accessToken: this.jwt.sign(user, { secret: process.env.JWT_SECRET, expiresIn: accessTtl }),
      refreshToken: this.jwt.sign({ accountId: acc.id, pwdSig: pwdSig(acc.passwordHash) }, { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '1d' }),
    };
  }

  @Public()
  @Post('login')
  async login(@Body() body: { email: string; password: string }, @Req() req: any) {
    const email = required(body.email, 'Nhập email hoặc số điện thoại').trim().toLowerCase();
    const acc = await this.prisma.account.findFirst({ where: { OR: [{ email }, { phone: email }] } });
    if (!acc) throw new UnauthorizedException('Sai tài khoản hoặc mật khẩu');
    if (acc.status === 'LOCKED') throw new UnauthorizedException('Tài khoản đã bị khóa. Liên hệ quản trị viên.');
    if (acc.lockedUntil && acc.lockedUntil > new Date()) {
      const mins = Math.ceil((acc.lockedUntil.getTime() - Date.now()) / 60000);
      throw new UnauthorizedException(`Sai mật khẩu quá ${Rules.MAX_FAILED_LOGINS} lần. Thử lại sau ${mins} phút.`);
    }
    const ok = await bcrypt.compare(body.password ?? '', acc.passwordHash);
    if (!ok) {
      const failed = acc.failedLogins + 1;
      const lock = failed >= Rules.MAX_FAILED_LOGINS;
      await this.prisma.account.update({
        where: { id: acc.id },
        data: {
          failedLogins: lock ? 0 : failed,
          lockedUntil: lock ? new Date(Date.now() + Rules.LOCK_MINUTES * 60000) : null,
        },
      });
      throw new UnauthorizedException(
        lock ? `Tài khoản bị khóa tạm ${Rules.LOCK_MINUTES} phút` : `Sai tài khoản hoặc mật khẩu (${failed}/${Rules.MAX_FAILED_LOGINS})`,
      );
    }
    await this.prisma.account.update({ where: { id: acc.id }, data: { failedLogins: 0, lockedUntil: null } });
    const tokens = await this.issueTokens(acc.id);
    await this.audit.log(tokens.user, 'LOGIN', 'Account', acc.id, undefined, { email: acc.email, role: acc.role, browser: String(req.headers['user-agent'] ?? '').slice(0, 200) }, clientIp(req));
    return tokens;
  }

  @Public()
  @Post('refresh')
  async refresh(@Body() body: { refreshToken: string }) {
    try {
      const payload = this.jwt.verify<{ accountId: number; pwdSig?: string }>(body.refreshToken, { secret: process.env.JWT_REFRESH_SECRET });
      const acc = await this.prisma.account.findUnique({ where: { id: payload.accountId } });
      if (!acc || acc.status !== 'ACTIVE') throw new Error();
      if (acc.lockedUntil && acc.lockedUntil > new Date()) throw new Error();
      if (!payload.pwdSig || payload.pwdSig !== pwdSig(acc.passwordHash)) throw new Error();
      return this.issueTokens(acc.id);
    } catch {
      throw new UnauthorizedException('Phiên đăng nhập đã hết hạn');
    }
  }

  /** BN1 Đăng ký tài khoản bệnh nhân. Có ô đồng ý xử lý dữ liệu sức khỏe riêng (Nghị định 356/2025/NĐ-CP). */
  @Public()
  @Post('register')
  async register(
    @Body()
    body: {
      fullName: string;
      email: string;
      phone?: string;
      password: string;
      dob?: string;
      gender?: string;
      consent: boolean;
      otp: string;
    },
  ) {
    const fullName = required(body.fullName, 'Nhập họ tên').trim();
    const email = required(body.email, 'Nhập email').trim().toLowerCase();
    const phone = typeof body.phone === 'string' && body.phone.trim() ? body.phone.trim() : null;
    const dob = body.dob ? dateOnly(body.dob) : null;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Email không hợp lệ');
    if ((body.password ?? '').length < 6) throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    if (!body.consent) throw new BadRequestException('Bạn cần đồng ý cho phòng khám xử lý dữ liệu sức khỏe');
    if (await this.prisma.account.findFirst({ where: { OR: [{ email }, ...(phone ? [{ phone }] : [])] } })) {
      throw new BadRequestException('Email hoặc số điện thoại đã được đăng ký');
    }
    await this.verifyOtp(email, body.otp);
    const passwordHash = await bcrypt.hash(body.password, 10);
    const acc = await createPatientWithCode(this.prisma, (code) =>
      this.prisma.account.create({
        data: {
          email,
          phone,
          role: Role.PATIENT,
          passwordHash,
          patients: {
            create: {
              code,
              fullName,
              phone,
              dob,
              gender: body.gender || null,
            },
          },
        },
      }),
    );
    return this.issueTokens(acc.id);
  }

  @Get('me')
  me(@CurrentUser() user: AuthUser) {
    return user;
  }

  @Post('change-password')
  async changePassword(@CurrentUser() user: AuthUser, @Body() body: { oldPassword: string; newPassword: string }) {
    const acc = await this.prisma.account.findUniqueOrThrow({ where: { id: user.accountId } });
    if (!(await bcrypt.compare(body.oldPassword ?? '', acc.passwordHash))) throw new BadRequestException('Mật khẩu cũ không đúng');
    if ((body.newPassword ?? '').length < 6) throw new BadRequestException('Mật khẩu mới tối thiểu 6 ký tự');
    await this.prisma.account.update({ where: { id: acc.id }, data: { passwordHash: await bcrypt.hash(body.newPassword, 10) } });
    return { ok: true };
  }
}
