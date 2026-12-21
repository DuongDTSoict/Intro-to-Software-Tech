import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';
import { PrismaService } from './prisma.service';
import { Rules } from './constants';
import { ensureDbConstraints } from './db-constraints';
import { dateOnly, fromMinutes, safeJsonParse, todayStr, toMinutes } from './util';

/**
 * Các cột ngày giờ được dời khi đưa dữ liệu demo sang ngày khác. Không gồm ngày sinh, và không gồm lịch làm việc:
 * lịch làm việc giữ cố định theo thứ trong tuần, chỉ chép tiếp cho các tuần sau/trước (xem extendSchedules).
 */
const COLUMNS: [string, string][] = [
  ['Account', 'createdAt'], ['Account', 'lockedUntil'], ['Appointment', 'createdAt'], ['Appointment', 'date'],
  ['Appointment', 'remindedAt'], ['AuditLog', 'createdAt'], ['Batch', 'createdAt'],
  ['Batch', 'expiry'], ['EmailLog', 'createdAt'], ['Invoice', 'createdAt'], ['Invoice', 'paidAt'],
  ['LabOrder', 'createdAt'], ['LabOrder', 'resultAt'], ['MedicalRecord', 'updatedAt'],
  ['OtpCode', 'createdAt'], ['OtpCode', 'expiresAt'], ['OtpCode', 'usedAt'],
  ['Patient', 'createdAt'], ['PaymentTxn', 'createdAt'], ['PaymentTxn', 'expiresAt'],
  ['Prescription', 'createdAt'], ['StockTxn', 'createdAt'], ['Visit', 'arrivedAt'],
  ['Visit', 'date'], ['Visit', 'endedAt'], ['Visit', 'startedAt'],
];

const escapeSqlStr = (s: string) => s.replace(/'/g, "''");
const escapeSqlIdent = (s: string) => s.replace(/\]/g, ']]');

function currentSchemaSig(): string {
  const summary = Prisma.dmmf.datamodel.models
    .map((m) => `${m.name}:${m.fields.map((f) => `${f.name}:${f.type}`).sort().join(',')}`)
    .sort()
    .join('|');
  return crypto.createHash('sha256').update(summary).digest('hex').slice(0, 16);
}

function currentKeyFp(): string {
  const fallback = ['dev-data-key', 'chi-dung-khi-phat-trien'].join('-');
  return crypto.createHash('sha256').update(process.env.DATA_KEY || fallback).digest('hex').slice(0, 12);
}

/**
 * Dời toàn bộ dữ liệu để ngày có lượt khám mới nhất thành `target` (YYYY-MM-DD).
 * Trả về số ngày đã dời (0 nếu không cần).
 */
export async function shiftDataTo(prisma: PrismaClient, target: string): Promise<{ days: number; from?: string }> {
  // Kiểm tra chặt định dạng YYYY-MM-DD và ngày có thật trên lịch trước khi tính toán SQL.
  const targetDate = dateOnly(target);
  const [{ latest }] = await prisma.$queryRawUnsafe<{ latest: string | null }[]>(
    'SELECT CONVERT(varchar(10), MAX([date]), 23) AS latest FROM Visit',
  );
  if (!latest) return { days: 0 };
  const days = Math.round((targetDate.getTime() - dateOnly(latest).getTime()) / 86400000);
  if (!Number.isInteger(days)) throw new Error(`Số ngày dời không hợp lệ cho ngày ${target}`);
  if (days === 0) return { days: 0, from: latest };
  await prisma.$transaction(
    COLUMNS.map(([t, c]) =>
      prisma.$executeRawUnsafe(`UPDATE [${t}] SET [${c}] = DATEADD(day, ${days}, [${c}]) WHERE [${c}] IS NOT NULL`),
    ),
  );
  await extendSchedules(prisma, target);
  await fitAppointments(prisma, target);
  return { days, from: latest };
}

const DAY = 86400_000;

/** Đảm bảo có lịch làm việc bao phủ cả trước và sau `target` (+3 tuần tới, -1 tuần trước). */
export async function extendSchedules(prisma: PrismaClient, target: string, weeksAhead = 3) {
  const targetMs = dateOnly(target).getTime();
  const until = targetMs + weeksAhead * 7 * DAY;
  const backFrom = targetMs - 7 * DAY;
  const [first, last] = await Promise.all([
    prisma.workSchedule.findFirst({ orderBy: { date: 'asc' } }),
    prisma.workSchedule.findFirst({ orderBy: { date: 'desc' } }),
  ]);
  if (!first || !last) return 0;

  let n = 0;
  // Mở rộng về tương lai nếu cần
  for (let d = last.date.getTime() + DAY; d <= until; d += DAY) {
    const src = await prisma.workSchedule.findMany({ where: { date: new Date(d - 7 * DAY) } });
    if (!src.length) continue;
    await prisma.workSchedule.createMany({
      data: src.map(({ staffId, roomId, startTime, endTime }) => ({ staffId, roomId, startTime, endTime, date: new Date(d) })),
    });
    n += src.length;
  }
  // Mở rộng về quá khứ nếu máy chạy ở ngày trước dữ liệu mẫu
  for (let d = first.date.getTime() - DAY; d >= backFrom; d -= DAY) {
    const src = await prisma.workSchedule.findMany({ where: { date: new Date(d + 7 * DAY) } });
    if (!src.length) continue;
    await prisma.workSchedule.createMany({
      data: src.map(({ staffId, roomId, startTime, endTime }) => ({ staffId, roomId, startTime, endTime, date: new Date(d) })),
    });
    n += src.length;
  }
  return n;
}

/**
 * Lịch hẹn còn hiệu lực từ `target` trở đi mà rơi ngoài ca làm của bác sĩ thì chuyển sang khung giờ trống
 * gần nhất của chính bác sĩ đó (ưu tiên cùng giờ, trong vòng 7 ngày) và tôn trọng cả Quy tắc 2.
 */
export async function fitAppointments(prisma: PrismaClient, target: string) {
  const start = dateOnly(target);
  const appts = await prisma.appointment.findMany({
    where: { status: 'BOOKED', date: { gte: start } },
    include: { doctor: { select: { specialtyId: true } } },
    orderBy: [{ date: 'asc' }, { slot: 'asc' }],
  });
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
    const hasRule2Conflict = async (t: number) =>
      !!(await prisma.appointment.findFirst({
        where: {
          patientId: a.patientId,
          date: new Date(t),
          status: 'BOOKED',
          id: { not: a.id },
          doctor: { specialtyId: a.doctor.specialtyId },
        },
      }));
    let dest: { t: number; slot: string } | null = null;
    for (let i = 0; i < 7 && !dest; i++) {
      const t = a.date.getTime() + i * DAY;
      const sch = await shifts(a.doctorId, t);
      if (!sch.length) continue;
      if (await hasRule2Conflict(t)) continue;
      const candidates = [a.slot];
      for (const s of sch) {
        for (let m = toMinutes(s.startTime); m + Rules.SLOT_MINUTES <= toMinutes(s.endTime); m += Rules.SLOT_MINUTES) {
          candidates.push(fromMinutes(m));
        }
      }
      for (const slot of candidates) {
        if (fits(sch, slot) && !(await taken(t, slot))) {
          dest = { t, slot };
          break;
        }
      }
    }
    if (!dest) continue;
    await prisma.appointment.update({ where: { id: a.id }, data: { date: new Date(dest.t), slot: dest.slot } });
    moved++;
  }
  return moved;
}

// ---------- Bản chụp dữ liệu demo ----------
const SNAP_DIR = path.resolve(__dirname, '../../../backup');
const SNAP_BAK = path.join(SNAP_DIR, 'demo-snapshot.bak');
const SNAP_STATE = path.join(SNAP_DIR, 'demo-snapshot.json');
type SnapState = { date: string; takenAt: string; restoredOn?: string; bakPath?: string; schemaSig?: string; keyFp?: string };

const dbName = () => /database=([^;]+)/i.exec(process.env.DATABASE_URL ?? '')?.[1] ?? 'PhongKham';
const masterClient = () =>
  new PrismaClient({ datasources: { db: { url: (process.env.DATABASE_URL ?? '').replace(/database=[^;]+/i, 'database=master') } } });

export function snapshotState(): SnapState | null {
  if (!fs.existsSync(SNAP_STATE)) return null;
  const st = safeJsonParse<SnapState | null>(fs.readFileSync(SNAP_STATE, 'utf8'), null);
  if (!st) return null;
  const bakFile = st.bakPath || SNAP_BAK;
  return fs.existsSync(bakFile) ? { ...st, bakPath: bakFile } : null;
}

const saveState = (s: SnapState) => fs.writeFileSync(SNAP_STATE, JSON.stringify(s, null, 2));

/** Chụp dữ liệu hiện tại làm bản chuẩn. Nếu thư mục backup/ bị SQL Server chặn quyền ghi thì fallback sang thư mục mặc định của SQL Server. */
export async function takeSnapshot(prisma: PrismaClient) {
  fs.mkdirSync(SNAP_DIR, { recursive: true });
  const db = escapeSqlIdent(dbName());
  let bakPath = SNAP_BAK;
  try {
    await prisma.$executeRawUnsafe(`BACKUP DATABASE [${db}] TO DISK = N'${escapeSqlStr(bakPath)}' WITH INIT, FORMAT`);
  } catch (primaryErr) {
    const [{ dir }] = await prisma.$queryRawUnsafe<{ dir: string | null }[]>(
      `SELECT CAST(SERVERPROPERTY('InstanceDefaultBackupPath') AS nvarchar(4000)) AS dir`,
    );
    if (!dir) throw primaryErr;
    bakPath = path.join(dir, `${dbName()}-demo-snapshot.bak`);
    await prisma.$executeRawUnsafe(`BACKUP DATABASE [${db}] TO DISK = N'${escapeSqlStr(bakPath)}' WITH INIT, FORMAT`);
  }
  const today = todayStr();
  saveState({ date: today, takenAt: new Date().toISOString(), restoredOn: today, bakPath, schemaSig: currentSchemaSig(), keyFp: currentKeyFp() });
  return bakPath;
}

/** Khôi phục bản chuẩn rồi dời dữ liệu lên `target`. Kiểm tra khớp schema & tạo lại ràng buộc SQL sau khi khôi phục. */
export async function restoreSnapshot(prisma: PrismaClient, target = todayStr()) {
  dateOnly(target);
  const st = snapshotState();
  if (!st) throw new Error('Chưa có bản chụp dữ liệu demo (chạy npm run demo:snapshot)');
  if (st.schemaSig && st.schemaSig !== currentSchemaSig()) {
    throw new Error('Bản chụp demo-snapshot.bak khác cấu trúc bảng hiện tại. Hãy chạy "npm run demo:snapshot" để chụp lại bản mới.');
  }
  if (st.keyFp && st.keyFp !== currentKeyFp()) {
    throw new Error('DATA_KEY trong .env khác khóa lúc chụp demo-snapshot.bak. Không khôi phục để tránh hỏng số CCCD đã mã hóa.');
  }
  const bakFile = st.bakPath || SNAP_BAK;
  const db = escapeSqlIdent(dbName());
  await prisma.$disconnect();
  const m = masterClient();
  try {
    await m.$executeRawUnsafe(`ALTER DATABASE [${db}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE`);
    await m.$executeRawUnsafe(`RESTORE DATABASE [${db}] FROM DISK = N'${escapeSqlStr(bakFile)}' WITH REPLACE`);
  } finally {
    await m.$executeRawUnsafe(`ALTER DATABASE [${db}] SET MULTI_USER`).catch(() => undefined);
    await m.$disconnect();
  }
  await prisma.$connect();
  await ensureDbConstraints(prisma);
  const r = await shiftDataTo(prisma, target);
  saveState({ ...st, restoredOn: target });
  return r;
}

/**
 * Chế độ demo: nếu đặt DEMO_ROLL_UNTIL=YYYY-MM-DD:
 * - Lúc khởi động (TRƯỚC app.listen): khôi phục bản chụp (nếu schema/key khớp) và dời ngày lên hôm nay.
 * - Trong lúc đang phục vụ HTTP (interval 5 phút): CHỈ chạy shiftDataTo / extendSchedules không gây ngắt kết nối.
 */
@Injectable()
export class DemoDatesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger('DemoDates');
  private timer?: NodeJS.Timeout;
  private until = process.env.DEMO_ROLL_UNTIL;
  private busy = false;

  constructor(private prisma: PrismaService) {}

  async onApplicationBootstrap() {
    if (!this.until) return;
    await this.roll(true);
    this.timer = setInterval(() => {
      void this.roll(false);
    }, 5 * 60 * 1000).unref();
  }

  onModuleDestroy() {
    if (this.timer) clearInterval(this.timer);
  }

  private async roll(allowRestore: boolean) {
    const today = todayStr();
    if (!this.until || today > this.until || this.busy) return;
    this.busy = true;
    try {
      const snap = snapshotState();
      if (allowRestore && snap && snap.restoredOn !== today) {
        if ((!snap.schemaSig || snap.schemaSig === currentSchemaSig()) && (!snap.keyFp || snap.keyFp === currentKeyFp())) {
          const r = await restoreSnapshot(this.prisma, today);
          this.log.log(`Đã khôi phục bản chụp dữ liệu demo (${snap.date}) và dời ${r.days} ngày lên ${today}`);
          return;
        }
        this.log.warn('Bỏ qua khôi phục demo-snapshot.bak vì khác schema hoặc DATA_KEY — chỉ dời ngày hiện tại.');
      }
      const [{ latest }] = await this.prisma.$queryRawUnsafe<{ latest: string | null }[]>(
        'SELECT CONVERT(varchar(10), MAX([date]), 23) AS latest FROM Visit',
      );
      if (!latest || latest >= today) {
        await extendSchedules(this.prisma, today);
        return;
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
