import { Controller, ForbiddenException, Get, InternalServerErrorException, NotFoundException, Param, ParseIntPipe, Res } from '@nestjs/common';
import type { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser } from '../common/auth';
import { Role, VisitStatus } from '../common/constants';
import { dateOnly, todayStr } from '../common/util';
import { UPLOAD_DIR } from './doctor.controller';
import { decryptBuffer } from '../common/crypto';

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };

/** Tệp kết quả cận lâm sàng không công khai: chỉ bác sĩ phụ trách/CLS liên quan và chính bệnh nhân đó (khi đã có kết luận) mở được. */
@Controller('files')
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('lab/:orderId')
  async lab(@CurrentUser() user: AuthUser, @Param('orderId', ParseIntPipe) orderId: number, @Res() res: Response) {
    const order = await this.prisma.labOrder.findUnique({ where: { id: orderId }, include: { room: true, visit: { include: { patient: true } } } });
    if (!order?.attachment) throw new NotFoundException('Không có tệp đính kèm');

    let allowed = false;
    if (user.role === Role.PATIENT) {
      const doneStatus = order.visit.status === VisitStatus.COMPLETED || order.visit.status === VisitStatus.AWAITING_DISPENSE;
      allowed = order.visit.patient.accountId === user.accountId && doneStatus;
    } else if (user.role === Role.DOCTOR && user.staffId) {
      if (order.visit.doctorId === user.staffId || order.performedById === user.staffId) {
        allowed = true;
      } else if (user.doctorType === 'LAB' && order.roomId) {
        // Đồng bộ quy tắc labRooms(): nếu bác sĩ CLS có lịch hôm nay thì chỉ xem phòng được phân ca hôm nay.
        const todaySch = await this.prisma.workSchedule.findMany({ where: { staffId: user.staffId, date: dateOnly(todayStr()) }, select: { roomId: true } });
        if (todaySch.length) {
          allowed = todaySch.some((s) => s.roomId === order.roomId);
        } else {
          const me = await this.prisma.staff.findUnique({ where: { id: user.staffId }, select: { specialtyId: true } });
          allowed = !!me?.specialtyId && order.room?.specialtyId === me.specialtyId;
        }
      }
    }
    if (!allowed) throw new ForbiddenException('Bạn không có quyền truy cập tệp kết quả này');

    const safeName = path.basename(order.attachment);
    const file = path.join(UPLOAD_DIR, safeName);
    if (!fs.existsSync(file)) throw new NotFoundException('Tệp không còn trên máy chủ');
    let content: Buffer;
    try {
      content = decryptBuffer(fs.readFileSync(file));
    } catch {
      throw new InternalServerErrorException('Không thể giải mã tệp đính kèm');
    }
    await this.audit.log(user, 'VIEW', 'LabFile', orderId, undefined, { patient: `${order.visit.patient.code} · ${order.visit.patient.fullName}`, file: safeName });
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Content-Disposition', `inline; filename="${safeName.replace(/"/g, '')}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    res.setHeader('Cache-Control', 'no-store');
    res.send(content);
  }
}
