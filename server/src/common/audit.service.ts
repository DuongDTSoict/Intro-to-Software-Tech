import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { AuthUser } from './auth';
import { currentIp } from './request-context';

function safeStringify(value: unknown): string {
  const seen = new WeakSet<object>();
  return JSON.stringify(value, (_key, val) => {
    if (typeof val === 'bigint') return val.toString();
    if (val && typeof val === 'object') {
      if (seen.has(val)) return '[Circular]';
      seen.add(val);
    }
    return val;
  });
}

/** HT2 Nhật ký truy cập: ai đã xem hoặc sửa hồ sơ nào, lúc nào. */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');
  constructor(private readonly prisma: PrismaService) {}

  async log(
    user: AuthUser | undefined,
    action: string,
    entity: string,
    entityId?: string | number,
    oldValue?: unknown,
    newValue?: unknown,
    ip?: string,
  ) {
    try {
      await this.prisma.auditLog.create({
        data: {
          accountId: user?.accountId,
          action,
          entity,
          entityId: entityId === undefined ? null : String(entityId),
          oldValue: oldValue === undefined ? null : safeStringify(oldValue),
          newValue: newValue === undefined ? null : safeStringify(newValue),
          ip: ip ?? currentIp() ?? null,
        },
      });
    } catch (e: any) {
      this.logger.warn(`Ghi nhật ký thất bại (${action} ${entity}): ${e?.message ?? e}`);
    }
  }
}
