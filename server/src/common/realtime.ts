import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import type { Server, Socket } from 'socket.io';
import { tap } from 'rxjs';
import { PrismaService } from './prisma.service';
import { AuthUser, pwdSig } from './auth';
import { Role } from './constants';

const STAFF_ROLES = [Role.RECEPTIONIST, Role.DOCTOR, Role.PHARMACIST, Role.ADMIN];
const PATIENT_SAFE_AREAS = new Set(['queue', 'appointments']);

/**
 * Hàng đợi tự cập nhật (Socket.IO). Máy chủ chỉ phát tín hiệu "khu vực X vừa đổi",
 * phân phòng theo vai trò để bệnh nhân không nhận tín hiệu nghiệp vụ nội bộ (thu tiền, kho, CLS).
 */
@WebSocketGateway({
  path: '/socket.io',
  cors: {
    origin: (origin: string | undefined, cb: (err: Error | null, allow?: boolean) => void) => {
      const cfg = process.env.CORS_ORIGIN?.trim();
      if (!origin || !cfg) return cb(null, true);
      const allowed = cfg.split(',').map((s) => s.trim()).filter(Boolean);
      return cb(null, allowed.includes(origin));
    },
  },
})
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer() server: Server;
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(client: Socket) {
    try {
      const token = String(client.handshake.auth?.token ?? '');
      const payload = this.jwt.verify<AuthUser>(token, { secret: process.env.JWT_SECRET });
      const acc = await this.prisma.account.findUnique({
        where: { id: payload.accountId },
        include: { staff: { select: { active: true } } },
      });
      if (!acc || acc.status !== 'ACTIVE' || (acc.staff && !acc.staff.active)) {
        client.disconnect(true);
        return;
      }
      if (payload.pwdSig && payload.pwdSig !== pwdSig(acc.passwordHash)) {
        client.disconnect(true);
        return;
      }
      client.data.accountId = acc.id;
      client.data.role = acc.role;
      await client.join(`role:${acc.role}`);
      await client.join(`acc:${acc.id}`);
    } catch {
      client.disconnect(true);
    }
  }

  disconnectAccount(accountId: number) {
    this.server?.in(`acc:${accountId}`).disconnectSockets(true);
  }

  emit(areas: string[]) {
    if (!this.server || !areas.length) return;
    const at = Date.now();
    // Nhân viên nhận đủ các khu vực liên quan.
    const staffRooms = STAFF_ROLES.map((r) => `role:${r}`);
    this.server.to(staffRooms).emit('changed', { areas, at });
    // Bệnh nhân chỉ nhận tín hiệu hàng đợi / lịch hẹn.
    const patAreas = areas.filter((a) => PATIENT_SAFE_AREAS.has(a));
    if (patAreas.length) {
      this.server.to(`role:${Role.PATIENT}`).emit('changed', { areas: patAreas, at });
    }
  }
}

/** Khu vực bị ảnh hưởng theo đường dẫn API. */
function areasFor(url: string): string[] {
  if (url.includes('/reception/invoices') || url.includes('/payments')) return ['billing', 'queue', 'pharmacy', 'lab'];
  if (url.includes('/reception/')) return ['queue', 'appointments'];
  if (url.includes('/doctor/lab-orders')) return ['lab', 'queue'];
  if (/\/doctor\/visits\/\d+\/finish/.test(url)) return ['queue', 'billing', 'lab', 'appointments']; // có thể kèm hẹn tái khám
  if (url.includes('/doctor/')) return ['queue', 'billing', 'lab'];
  if (url.includes('/pharmacy/')) return ['pharmacy', 'queue', 'stock'];
  if (url.includes('/me/appointments')) return ['appointments', 'queue'];
  if (url.includes('/admin/invoices')) return ['billing', 'pharmacy', 'queue'];
  if (url.includes('/admin/schedules')) return ['appointments'];
  return [];
}

@Injectable()
export class RealtimeInterceptor implements NestInterceptor {
  constructor(private readonly gateway: RealtimeGateway) {}
  intercept(ctx: ExecutionContext, next: CallHandler) {
    const req = ctx.switchToHttp().getRequest();
    return next.handle().pipe(
      tap(() => {
        if (req?.method && req.method !== 'GET') {
          const areas = areasFor(req.originalUrl ?? req.url ?? '');
          if (areas.length) this.gateway.emit(areas);
        }
      }),
    );
  }
}
