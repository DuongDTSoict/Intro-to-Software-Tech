import {
  CanActivate,
  createParamDecorator,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import * as crypto from 'crypto';
import { RoleName } from './constants';
import { PrismaService } from './prisma.service';

export const pwdSig = (passwordHash: string) => crypto.createHash('sha256').update(passwordHash).digest('hex').slice(0, 12);

export interface AuthUser {
  accountId: number;
  role: RoleName;
  staffId?: number;
  doctorType?: string | null;
  email: string;
  name: string;
  pwdSig?: string;
}

export const IS_PUBLIC = 'isPublic';
export const ROLES = 'roles';
export const Public = () => SetMetadata(IS_PUBLIC, true);
export const Roles = (...roles: RoleName[]) => SetMetadata(ROLES, roles);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  return ctx.switchToHttp().getRequest().user;
});

/** Mọi API (trừ @Public) đều qua đây: xác thực JWT, đối chiếu trạng thái Account trong DB rồi kiểm tra vai trò. */
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string | undefined = req.headers.authorization;
    if (!header?.startsWith('Bearer ')) throw new UnauthorizedException('Chưa đăng nhập');

    let payload: AuthUser;
    try {
      payload = this.jwt.verify<AuthUser>(header.slice(7), { secret: process.env.JWT_SECRET });
    } catch {
      throw new UnauthorizedException('Phiên đăng nhập đã hết hạn');
    }

    // Đối chiếu live DB: thu hồi tức thời token khi khóa tài khoản, hạ quyền, vô hiệu hóa nhân sự hoặc đổi mật khẩu.
    const acc = await this.prisma.account.findUnique({
      where: { id: payload.accountId },
      include: { staff: { select: { id: true, active: true, doctorType: true, fullName: true } } },
    });
    if (!acc || acc.status !== 'ACTIVE') {
      throw new UnauthorizedException('Tài khoản đã bị khóa hoặc không tồn tại');
    }
    // Cố ý KHÔNG xét lockedUntil: khóa tạm do nhập sai mật khẩu chỉ chặn đăng nhập mới. Nếu xét ở đây thì
    // bất kỳ ai biết email cũng đá được nhân viên đang làm việc ra ngoài bằng 5 lần nhập sai.
    if (acc.staff && !acc.staff.active) {
      throw new UnauthorizedException('Tài khoản nhân sự đã ngừng hoạt động');
    }
    if (payload.pwdSig && payload.pwdSig !== pwdSig(acc.passwordHash)) {
      throw new UnauthorizedException('Phiên đăng nhập đã hết hiệu lực do mật khẩu vừa thay đổi');
    }

    req.user = {
      ...payload,
      role: acc.role as RoleName,
      email: acc.email,
      staffId: acc.staff?.id,
      doctorType: acc.staff?.doctorType ?? null,
      name: acc.staff?.fullName ?? payload.name,
    };

    const roles = this.reflector.getAllAndOverride<RoleName[]>(ROLES, targets);
    if (roles?.length && !roles.includes(req.user.role)) {
      throw new ForbiddenException('Bạn không có quyền thực hiện thao tác này');
    }
    return true;
  }
}
