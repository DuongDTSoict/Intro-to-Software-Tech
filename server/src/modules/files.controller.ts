import { Controller, ForbiddenException, Get, NotFoundException, Param, ParseIntPipe, Res } from '@nestjs/common';
import type { Response } from 'express';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaService } from '../common/prisma.service';
import { AuditService } from '../common/audit.service';
import { AuthUser, CurrentUser } from '../common/auth';
import { Role } from '../common/constants';
import { UPLOAD_DIR } from './doctor.controller';
import { decryptBuffer } from '../common/crypto';

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.pdf': 'application/pdf' };

/** Tệp kết quả cận lâm sàng không công khai: chỉ bác sĩ và chính bệnh nhân đó mở được. */
@Controller('files')
export class FilesController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get('lab/:orderId')
  async lab(@CurrentUser() user: AuthUser, @Param('orderId', ParseIntPipe) orderId: number, @Res() res: Response) {
    const order = await this.prisma.labOrder.findUnique({ where: { id: orderId }, include: { visit: { include: { patient: true } } } });
    if (!order?.attachment) throw new NotFoundException('Không có tệp đính kèm');
    const allowed = user.role === Role.DOCTOR || (user.role === Role.PATIENT && order.visit.patient.accountId === user.accountId);
    if (!allowed) throw new ForbiddenException();
    const file = path.join(UPLOAD_DIR, path.basename(order.attachment));
    if (!fs.existsSync(file)) throw new NotFoundException('Tệp không còn trên máy chủ');
    await this.audit.log(user, 'VIEW', 'LabFile', orderId, undefined, { patient: `${order.visit.patient.code} · ${order.visit.patient.fullName}`, file: order.attachment });
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream');
    res.setHeader('Cache-Control', 'no-store');
    res.send(decryptBuffer(fs.readFileSync(file)));
  }
}
