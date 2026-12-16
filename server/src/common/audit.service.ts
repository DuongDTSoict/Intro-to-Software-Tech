import { Injectable } from '@nestjs/common';
import { PrismaService } from './prisma.service';
import { AuthUser } from './auth';
import { currentIp } from './request-context';

/** HT2 Nhật ký truy cập: ai đã xem hoặc sửa hồ sơ nào, lúc nào. */
@Injectable()
export class AuditService {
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
    await this.prisma.auditLog.create({
      data: {
        accountId: user?.accountId,
        action,
        entity,
        entityId: entityId === undefined ? null : String(entityId),
        oldValue: oldValue === undefined ? null : JSON.stringify(oldValue),
        newValue: newValue === undefined ? null : JSON.stringify(newValue),
        ip: ip ?? currentIp() ?? null,
      },
    });
  }
}
