import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { VisitStatus } from '../common/constants';
import { dateOnly, todayStr } from '../common/util';

/** Hàng đợi khám: thứ tự gọi theo quy tắc đặt lịch 5 (mức ưu tiên, rồi số thứ tự). */
@Injectable()
export class QueueService {
  constructor(private readonly prisma: PrismaService) {}

  waitingFor(doctorId: number, date = todayStr()) {
    return this.prisma.visit.findMany({
      where: { doctorId, date: dateOnly(date), status: VisitStatus.WAITING },
      orderBy: [{ priority: 'asc' }, { queueNo: 'asc' }],
      include: { patient: true, room: true, appointment: true },
    });
  }

  async peopleAhead(visitId: number) {
    return (await this.aheadInfo(visitId)).ahead;
  }

  /** Số người được gọi trước, và trong đó bao nhiêu người ưu tiên (cấp cứu, quay lại sau CLS) chen lên dù số thứ tự lớn hơn. */
  async aheadInfo(visitId: number) {
    const v = await this.prisma.visit.findUnique({ where: { id: visitId } });
    if (!v || v.status !== VisitStatus.WAITING) return { ahead: 0, priorityAhead: 0 };
    const list = await this.waitingFor(v.doctorId, v.date.toISOString().slice(0, 10));
    const before = list.slice(0, Math.max(0, list.findIndex((x) => x.id === visitId)));
    return { ahead: before.length, priorityAhead: before.filter((x) => x.priority < v.priority && x.queueNo > v.queueNo).length };
  }

  async nextQueueNo(roomId: number, date = todayStr(), db: Prisma.TransactionClient | PrismaService = this.prisma) {
    const agg = await db.visit.aggregate({ where: { roomId, date: dateOnly(date) }, _max: { queueNo: true } });
    return (agg._max.queueNo ?? 0) + 1;
  }
}
