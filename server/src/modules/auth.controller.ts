import { BadRequestException, Body, ConflictException, Controller, Get, Post, Req, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { MailService, mailLayout } from '../common/mail.service';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser, Public, pwdSig } from '../common/auth';
import { RealtimeGateway } from '../common/realtime';
import { Role, RoleName, Rules } from '../common/constants';
import { birthDate, optPhone, reqStr } from '../common/util';
import { clientIp } from '../common/request-context';

export async function nextPatientCode(prisma: PrismaService, offset = 0): Promise<string> {
  const last = await prisma.patient.findFirst({ orderBy: { id: 'desc' }, select: { id: true } });
  return `BN${String((last?.id ?? 0) + 1 + offset).padStart(6, '0')}`;
}

/** Chống trùng mã BNxxxxxx khi nhiều request tạo hồ sơ đồng thời (chỉ retry khi P2002 ở trường code). */
export async function createPatientWithCode<T>(prisma: PrismaService, createFn: (code: string) => Promise<T>): Promise<T> {
  const tries = 12;
  for (let attempt = 0; attempt < tries; attempt++) {
    // Từ lần thử thứ ba lấy độ lệch ngẫu nhiên, nếu không thì nhiều quầy cùng thử lại sẽ cứ trùng nhau.
    const code = await nextPatientCode(prisma, attempt < 2 ? attempt : crypto.randomInt(0, attempt * 4));
    try {
      return await createFn(code);
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        const target = String((e.meta as any)?.target ?? '');
        const isCodeCollision = !target || /code/i.test(target);
        if (isCodeCollision && attempt < tries - 1) continue;
        if (/email|phone/i.test(target)) {
          throw new ConflictException('Email hoặc số điện thoại đã được đăng ký');
        }
      }
      throw e;
    }
  }
  throw new BadRequestException('Không cấp được mã hồ sơ bệnh nhân, vui lòng thử lại');
}

/** Mã của lần chạy máy chủ hiện tại: đổi mỗi lần khởi động, giao diện so mã này để bỏ phiên đăng nhập của lần chạy trước. */
const BOOT_ID = crypto.randomUUID();

@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
    private readonly mail: MailService,
    private readonly realtime: RealtimeGateway,
  ) {}

  private otpHash(email: string, code: string) {
    const secret = process.env.JWT_SECRET;
    if (!secret) throw new Error('JWT_SECRET chưa được cấu hình');
    return crypto.createHmac('sha256', secret).update(`${email}:${code}`).digest('hex');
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
    const email = reqStr(body?.email, 'Nhập email', 254).toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Email không hợp lệ');
    if (await this.prisma.account.findUnique({ where: { email } })) throw new BadRequestException('Email đã được đăng ký');
    const recent = await this.prisma.otpCode.findFirst({ where: { email, createdAt: { gt: new Date(Date.now() - 60_000) } } });
    if (recent) throw new BadRequestException('Vui lòng đợi 60 giây trước khi gửi lại mã');
    const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
    const otp = await this.prisma.otpCode.create({ data: { email, codeHash: this.otpHash(email, code), expiresAt: new Date(Date.now() + 10 * 60_000) } });
    const mailStatus = await this.mail.send(
      'OTP',
      email,
      `Mã xác thực đăng ký: ${code}`,
      mailLayout('Mã xác thực đăng ký tài khoản', `<p>Mã của bạn là</p><p style="font-size:28px;font-weight:700;letter-spacing:6px;color:#0f766e">${code}</p><p>Mã có hiệu lực trong 10 phút. Không chia sẻ mã này cho bất kỳ ai.</p>`),
    );
    if (mailStatus === 'FAILED') {
      // Thư không đi: xóa mã để người dùng gửi lại được ngay, không báo "đã gửi" sai sự thật.
      await this.prisma.otpCode.deleteMany({ where: { id: otp.id } });
      throw new ServiceUnavailableException('Không gửi được email xác thực, vui lòng thử lại sau');
    }
    // Khi chưa cấu hình SMTP (môi trường học tập), trả mã về để thử được luồng đăng ký.
    return { sent: true, devCode: !this.mail.configured && process.env.NODE_ENV !== 'production' ? code : undefined };
  }

  private async verifyOtp(email: string, code: unknown) {
    const otp = await this.prisma.otpCode.findFirst({ where: { email, usedAt: null }, orderBy: { id: 'desc' } });
    if (!otp || otp.expiresAt < new Date()) throw new BadRequestException('Mã xác thực đã hết hạn, vui lòng gửi lại');

    // Chiếm 1 lượt thử nguyên tử TRƯỚC khi so khớp: chống dò brute-force song song vượt trần 5 lần.
    const consumed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, usedAt: null, expiresAt: { gt: new Date() }, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    if (consumed.count === 0) throw new BadRequestException('Nhập sai quá 5 lần hoặc mã đã hết hạn, vui lòng gửi lại mã');

    const givenHash = Buffer.from(this.otpHash(email, typeof code === 'string' ? code.trim() : ''), 'utf8');
    const storedHash = Buffer.from(otp.codeHash, 'utf8');
    const matched = givenHash.length === storedHash.length && crypto.timingSafeEqual(givenHash, storedHash);
    if (!matched) throw new BadRequestException('Mã xác thực không đúng');

    const claimed = await this.prisma.otpCode.updateMany({
      where: { id: otp.id, usedAt: null },
      data: { usedAt: new Date() },
    });
    if (claimed.count === 0) throw new BadRequestException('Mã xác thực đã được sử dụng, vui lòng gửi lại');
  }

  private async issueTokens(accountId: number) {
    const acc = await this.prisma.account.findUniqueOrThrow({
      where: { id: accountId },
      include: { staff: true, patients: { where: { relation: null }, take: 1 } },
    });
    const sig = pwdSig(acc.passwordHash);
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
      accessToken: this.jwt.sign({ ...user, pwdSig: sig }, { secret: process.env.JWT_SECRET, expiresIn: accessTtl }),
      refreshToken: this.jwt.sign({ accountId: acc.id, pwdSig: sig }, { secret: process.env.JWT_REFRESH_SECRET, expiresIn: '1d' }),
    };
  }

  @Public()
  @Post('login')
  async login(@Body() body: { email: string; password: string }, @Req() req: any) {
    const email = reqStr(body?.email, 'Nhập email hoặc số điện thoại', 254).toLowerCase();
    const password = typeof body?.password === 'string' ? body.password : '';
    const acc = await this.prisma.account.findFirst({ where: { OR: [{ email }, { phone: email }] }, include: { staff: { select: { active: true } } } });
    if (!acc) throw new UnauthorizedException('Sai tài khoản hoặc mật khẩu');
    if (acc.status === 'LOCKED' || (acc.staff && !acc.staff.active)) throw new UnauthorizedException('Tài khoản đã bị khóa. Liên hệ quản trị viên.');
    if (acc.lockedUntil && acc.lockedUntil > new Date()) {
      const mins = Math.ceil((acc.lockedUntil.getTime() - Date.now()) / 60000);
      throw new UnauthorizedException(`Sai mật khẩu quá ${Rules.MAX_FAILED_LOGINS} lần. Thử lại sau ${mins} phút.`);
    }
    const ok = await bcrypt.compare(password, acc.passwordHash);
    if (!ok) {
      // Cập nhật failedLogins & lockedUntil nguyên tử trong SQL Server (chống mất đếm khi đăng nhập sai song song).
      const lockUntil = new Date(Date.now() + Rules.LOCK_MINUTES * 60000);
      const [row] = await this.prisma.$queryRawUnsafe<{ failedLogins: number; lockedUntil: Date | null }[]>(
        `UPDATE [Account]
         SET [failedLogins] = CASE WHEN [failedLogins] + 1 >= @P1 THEN 0 ELSE [failedLogins] + 1 END,
             [lockedUntil] = CASE WHEN [failedLogins] + 1 >= @P1 THEN @P2 ELSE [lockedUntil] END
         OUTPUT INSERTED.[failedLogins], INSERTED.[lockedUntil]
         WHERE [id] = @P3`,
        Rules.MAX_FAILED_LOGINS,
        lockUntil,
        acc.id,
      );
      const lockedNow = row?.lockedUntil && new Date(row.lockedUntil) > new Date();
      throw new UnauthorizedException(
        lockedNow
          ? `Tài khoản bị khóa tạm ${Rules.LOCK_MINUTES} phút`
          : `Sai tài khoản hoặc mật khẩu (${row?.failedLogins ?? 1}/${Rules.MAX_FAILED_LOGINS})`,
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
      const token = typeof body?.refreshToken === 'string' ? body.refreshToken : '';
      if (!token) throw new Error();
      const payload = this.jwt.verify<{ accountId: number; pwdSig?: string }>(token, { secret: process.env.JWT_REFRESH_SECRET });
      const acc = await this.prisma.account.findUnique({ where: { id: payload.accountId }, include: { staff: { select: { active: true } } } });
      if (!acc || acc.status !== 'ACTIVE' || (acc.staff && !acc.staff.active)) throw new Error();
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
    const fullName = reqStr(body?.fullName, 'Nhập họ tên', 200);
    const email = reqStr(body?.email, 'Nhập email', 254).toLowerCase();
    const phone = optPhone(body?.phone);
    const dob = body?.dob ? birthDate(body.dob) : null;
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new BadRequestException('Email không hợp lệ');
    if (typeof body?.password !== 'string' || body.password.length < 6) throw new BadRequestException('Mật khẩu tối thiểu 6 ký tự');
    if (!body?.consent) throw new BadRequestException('Bạn cần đồng ý cho phòng khám xử lý dữ liệu sức khỏe');
    const gender = body?.gender ? (['NAM', 'NU', 'KHAC'].includes(body.gender) ? body.gender : null) : null;
    if (await this.prisma.account.findFirst({ where: { OR: [{ email }, ...(phone ? [{ phone }] : [])] } })) {
      throw new BadRequestException('Email hoặc số điện thoại đã được đăng ký');
    }
    await this.verifyOtp(email, body?.otp);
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
              gender,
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
    const oldPassword = typeof body?.oldPassword === 'string' ? body.oldPassword : '';
    const newPassword = typeof body?.newPassword === 'string' ? body.newPassword : '';
    const acc = await this.prisma.account.findUniqueOrThrow({ where: { id: user.accountId } });
    if (!(await bcrypt.compare(oldPassword, acc.passwordHash))) throw new BadRequestException('Mật khẩu cũ không đúng');
    if (newPassword.length < 6) throw new BadRequestException('Mật khẩu mới tối thiểu 6 ký tự');
    await this.prisma.account.update({ where: { id: acc.id }, data: { passwordHash: await bcrypt.hash(newPassword, 10) } });
    await this.audit.log(user, 'CHANGE_PASSWORD', 'Account', acc.id, undefined, { email: acc.email });
    this.realtime.disconnectAccount(acc.id);
    // Cấp lại cặp token mới để tab đang thao tác không bị văng ra khi token cũ hết hạn.
    return this.issueTokens(acc.id);
  }
}
