import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import * as fs from 'fs';
import * as path from 'path';
import { PrismaClient } from '@prisma/client';
import { PrismaService } from './prisma.service';
import { Rules } from './constants';
import { dateOnly, fromMinutes, todayStr, toMinutes } from './util';

/**
 * Các cột ngày giờ được dời khi đưa dữ liệu demo sang ngày khác. Không gồm ngày sinh, và không gồm lịch làm việc:
 * lịch làm việc giữ cố định theo thứ trong tuần, chỉ chép tiếp cho các tuần sau (xem extendSchedules).
 */
const COLUMNS: [string, string][] = [
  ['Account', 'createdAt'], ['Appointment', 'createdAt'], ['Appointment', 'date'],
  ['Appointment', 'remindedAt'], ['AuditLog', 'createdAt'], ['Batch', 'createdAt'],
  ['Batch', 'expiry'], ['EmailLog', 'createdAt'], ['Invoice', 'createdAt'], ['Invoice', 'paidAt'],
  ['LabOrder', 'createdAt'], ['LabOrder', 'resultAt'], ['MedicalRecord', 'updatedAt'],
  ['OtpCode', 'createdAt'], ['OtpCode', 'expiresAt'], ['OtpCode', 'usedAt'],
  ['Patient', 'createdAt'], ['PaymentTxn', 'createdAt'], ['PaymentTxn', 'expiresAt'],
  ['Prescription', 'createdAt'], ['StockTxn', 'createdAt'], ['Visit', 'arrivedAt'],
  ['Visit', 'date'], ['Visit', 'endedAt'], ['Visit', 'startedAt'],
];

/**
 * Dời toàn bộ dữ liệu để ngày có lượt khám mới nhất thành `target` (YYYY-MM-DD).
 * Trả về số ngày đã dời (0 nếu không cần).
 */
export async function shiftDataTo(prisma: PrismaClient, target: string): Promise<{ days: number; from?: string }> {
  const [{ latest }] = await prisma.$queryRawUnsafe<{ latest: string | null }[]>(
    'SELECT CONVERT(varchar(10), MAX([date]), 23) AS latest FROM Visit');
  if (!latest) return { days: 0 };
  const days = Math.round((Date.parse(target) - Date.parse(latest)) / 86400000);
  if (days === 0) return { days: 0, from: latest };
  await prisma.$transaction(COLUMNS.map(([t, c]) =>
    prisma.$executeRawUnsafe(`UPDATE [${t}] SET [${c}] = DATEADD(day, ${days}, [${c}]) WHERE [${c}] IS NOT NULL`)));
  await extendSchedules(prisma, target);
  await fitAppointments(prisma, target);
  return { days, from: latest };
}

const DAY = 86400_000;

/** Đảm bảo có lịch làm việc tới `target` + 3 tuần: tuần nào chưa có thì chép y nguyên từ tuần trước đó. */
export async function extendSchedules(prisma: PrismaClient, target: string, weeksAhead = 3) {
  const until = dateOnly(target).getTime() + weeksAhead * 7 * DAY;
  const last = await prisma.workSchedule.findFirst({ orderBy: { date: 'desc' } });
  if (!last) return 0;
  let n = 0;
  for (let d = last.date.getTime() + DAY; d <= until; d += DAY) {
    const src = await prisma.workSchedule.findMany({ where: { date: new Date(d - 7 * DAY) } });
    if (!src.length) continue;
    await prisma.workSchedule.createMany({ data: src.map(({ staffId, roomId, startTime, endTime }) => ({ staffId, roomId, startTime, endTime, date: new Date(d) })) });
    n += src.length;
  }
  return n;
}

/**
 * Lịch hẹn còn hiệu lực từ `target` trở đi mà rơi ngoài ca làm của bác sĩ thì chuyển sang khung giờ trống
 * gần nhất của chính bác sĩ đó (ưu tiên cùng giờ, trong vòng 7 ngày).
 */
export async function fitAppointments(prisma: PrismaClient, target: string) {
  const start = dateOnly(target);
  const appts = await prisma.appointment.findMany({ where: { status: 'BOOKED', date: { gte: start } }, orderBy: [{ date: 'asc' }, { slot: 'asc' }] });
  const schedCache = new Map<string, { startTime: string; endTime: string }[]>();
  const shifts = async (doctorId: number, t: number) => {
    const key = `${doctorId}-${t}`;
    if (!schedCache.has(key)) schedCache.set(key, await prisma.workSchedule.findMany({ where: { staffId: doctorId, date: new Date(t) } }));
    return schedCache.get(key)!;
  };
  const fits = (sch: { startTime: string; endTime: string }[], slot: string) =>
    sch.some((s) => toMinutes(s.startTime) <= toMinutes(slot) && toMinutes(slot) + Rules.SLOT_MINUTES <= toMinutes(s.endTime));
  let moved = 0;
  for (const a of appts) {
    if (fits(await shifts(a.doctorId, a.date.getTime()), a.slot)) continue;
    const taken = async (t: number, slot: string) =>
      !!(await prisma.appointment.findFirst({ where: { doctorId: a.doctorId, date: new Date(t), slot, status: { not: 'CANCELLED' }, id: { not: a.id } } }));
    let dest: { t: number; slot: string } | null = null;
    for (let i = 0; i < 7 && !dest; i++) {
      const t = a.date.getTime() + i * DAY;
      const sch = await shifts(a.doctorId, t);
      if (!sch.length) continue;
      const candidates = [a.slot];
      for (const s of sch) for (let m = toMinutes(s.startTime); m + Rules.SLOT_MINUTES <= toMinutes(s.endTime); m += Rules.SLOT_MINUTES) candidates.push(fromMinutes(m));
      for (const slot of candidates) if (fits(sch, slot) && !(await taken(t, slot))) { dest = { t, slot }; break; }
    }
    if (!dest) continue;
    await prisma.appointment.update({ where: { id: a.id }, data: { date: new Date(dest.t), slot: dest.slot } });
    moved++;
  }
  return moved;
}

// ---------- Bản chụp dữ liệu demo ----------
// Lưu một bản sao lưu "chuẩn" của cơ sở dữ liệu. Mỗi ngày mới, máy chủ khôi phục đúng bản này rồi dời ngày lên hôm nay,
// nên dữ liệu demo giữ nguyên như nhau mỗi ngày dù trong ngày có thao tác thử.
const SNAP_DIR = path.resolve(__dirname, '../../../backup');
const SNAP_BAK = path.join(SNAP_DIR, 'demo-snapshot.bak');
const SNAP_STATE = path.join(SNAP_DIR, 'demo-snapshot.json');
type SnapState = { date: string; takenAt: string; restoredOn?: string };

const dbName = () => /database=([^;]+)/i.exec(process.env.DATABASE_URL ?? '')?.[1] ?? 'PhongKham';
const masterClient = () => new PrismaClient({ datasources: { db: { url: (process.env.DATABASE_URL ?? '').replace(/database=[^;]+/i, 'database=master') } } });
export const snapshotState = (): SnapState | null => (fs.existsSync(SNAP_STATE) && fs.existsSync(SNAP_BAK) ? JSON.parse(fs.readFileSync(SNAP_STATE, 'utf8')) : null);
const saveState = (s: SnapState) => fs.writeFileSync(SNAP_STATE, JSON.stringify(s, null, 2));

/** Chụp dữ liệu hiện tại làm bản chuẩn. */
export async function takeSnapshot(prisma: PrismaClient) {
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  await prisma.$executeRawUnsafe(`BACKUP DATABASE [${dbName()}] TO DISK = N'${SNAP_BAK}' WITH INIT, FORMAT`);
  const today = todayStr();
  saveState({ date: today, takenAt: new Date().toISOString(), restoredOn: today });
  return SNAP_BAK;
}

/** Khôi phục bản chuẩn rồi dời dữ liệu lên `target`. Mọi kết nối khác tới cơ sở dữ liệu bị ngắt trong lúc khôi phục. */
export async function restoreSnapshot(prisma: PrismaClient, target = todayStr()) {
  const st = snapshotState();
  if (!st) throw new Error('Chưa có bản chụp dữ liệu demo (chạy npm run demo:snapshot)');
  await prisma.$disconnect();
  const m = masterClient();
  try {
    await m.$executeRawUnsafe(`ALTER DATABASE [${dbName()}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE`);
    await m.$executeRawUnsafe(`RESTORE DATABASE [${dbName()}] FROM DISK = N'${SNAP_BAK}' WITH REPLACE`);
  } finally {
    await m.$executeRawUnsafe(`ALTER DATABASE [${dbName()}] SET MULTI_USER`).catch(() => undefined);
    await m.$disconnect();
  }
  await prisma.$connect();
  const r = await shiftDataTo(prisma, target);
  saveState({ ...st, restoredOn: target });
  return r;
}

/**
 * Chế độ demo: nếu đặt DEMO_ROLL_UNTIL=YYYY-MM-DD, mỗi ngày cho tới hết ngày đó:
 * - có bản chụp (npm run demo:snapshot): khôi phục bản chụp rồi dời lên hôm nay, dữ liệu y hệt mỗi ngày;
 * - chưa có bản chụp: chỉ dời toàn bộ dữ liệu lên hôm nay.
 */
@Injectable()
export class DemoDatesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DemoDates');
  private timer?: NodeJS.Timeout;
  private until = process.env.DEMO_ROLL_UNTIL;

  constructor(private prisma: PrismaService) {}

  async onApplicationBootstrap() {
    if (!this.until) return;
    await this.roll();
    this.timer = setInterval(() => this.roll(), 5 * 60 * 1000);
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private busy = false;

  private async roll() {
    const today = todayStr();
    if (today > this.until! || this.busy) return;
    this.busy = true;
    try {
      const snap = snapshotState();
      if (snap) {
        if (snap.restoredOn === today) return;
        const r = await restoreSnapshot(this.prisma, today);
        this.log.log(`Đã khôi phục bản chụp dữ liệu demo (${snap.date}) và dời ${r.days} ngày lên ${today}`);
        return;
      }
      const [{ latest }] = await this.prisma.$queryRawUnsafe<{ latest: string | null }[]>(
        'SELECT CONVERT(varchar(10), MAX([date]), 23) AS latest FROM Visit');
      if (!latest || latest >= today) {
        await extendSchedules(this.prisma, today); // vẫn chép tiếp lịch làm việc cho các tuần tới
        return; // chỉ dời dữ liệu lên, không bao giờ lùi
      }
      const r = await shiftDataTo(this.prisma, today);
      this.log.log(`Đã dời dữ liệu demo +${r.days} ngày: ${r.from} -> ${today}`);
    } catch (e) {
      this.log.error(`Không dời được dữ liệu demo: ${(e as Error).message}`);
    } finally {
      this.busy = false;
    }
  }
}
