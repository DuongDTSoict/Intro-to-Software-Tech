import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { JwtService } from '@nestjs/jwt';
import type { Server, Socket } from 'socket.io';
import { tap } from 'rxjs';

/**
 * Hàng đợi tự cập nhật (Socket.IO). Máy chủ chỉ phát tín hiệu "khu vực X vừa đổi",
 * không gửi dữ liệu; giao diện tự gọi lại API (đã kiểm tra quyền) để lấy dữ liệu mới.
 */
@WebSocketGateway({ path: '/socket.io', cors: { origin: true } })
export class RealtimeGateway implements OnGatewayConnection {
  @WebSocketServer() server: Server;
  constructor(private readonly jwt: JwtService) {}

  handleConnection(client: Socket) {
    try {
      this.jwt.verify(client.handshake.auth?.token ?? '', { secret: process.env.JWT_SECRET });
    } catch {
      client.disconnect(true);
    }
  }

  emit(areas: string[]) {
    this.server?.emit('changed', { areas, at: Date.now() });
  }
}

/** Khu vực bị ảnh hưởng theo đường dẫn API. */
function areasFor(url: string): string[] {
  if (url.includes('/reception/invoices') || url.includes('/payments')) return ['billing', 'queue', 'pharmacy', 'lab'];
  if (url.includes('/reception/')) return ['queue', 'appointments'];
  if (url.includes('/doctor/lab-orders')) return ['lab', 'queue'];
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
