import { Logger } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';

const log = new Logger('DbConstraints');

/**
 * Tạo idempotent các ràng buộc SQL Server mà Prisma schema chưa khai báo trực tiếp được
 * (filtered unique indexes & CHECK constraints). Chạy cả khi khởi động máy chủ lẫn khi seed.
 */
export async function ensureDbConstraints(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_Appointment_DoctorDateSlot')
      CREATE UNIQUE INDEX UQ_Appointment_DoctorDateSlot ON [Appointment]([doctorId], [date], [slot]) WHERE [status] <> 'CANCELLED';
  `);
  await prisma.$executeRawUnsafe(`
    IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_Visit_Appointment')
      CREATE UNIQUE INDEX UQ_Visit_Appointment ON [Visit]([appointmentId]) WHERE [appointmentId] IS NOT NULL;
  `);

  // Chỉ tạo unique filtered index cho Account.phone nếu không còn số trùng.
  const dups = await prisma.$queryRawUnsafe<{ phone: string; cnt: number }[]>(`
    SELECT [phone], COUNT(*) AS cnt FROM [Account]
    WHERE [phone] IS NOT NULL
    GROUP BY [phone]
    HAVING COUNT(*) > 1
  `);
  if (dups.length === 0) {
    await prisma.$executeRawUnsafe(`
      IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE name = 'UQ_Account_Phone')
        CREATE UNIQUE INDEX UQ_Account_Phone ON [Account]([phone]) WHERE [phone] IS NOT NULL;
    `);
  } else {
    log.warn(`Phát hiện ${dups.length} số điện thoại trùng trong Account — chưa tạo UQ_Account_Phone`);
  }

  const checks: [string, string, string][] = [
    ['Batch', 'CK_Batch_Quantity_NonNeg', '[quantity] >= 0'],
    ['Medicine', 'CK_Medicine_Reserved_NonNeg', '[reserved] >= 0'],
    ['Invoice', 'CK_Invoice_Total_NonNeg', '[total] >= 0'],
    ['Invoice', 'CK_Invoice_Discount_Bounds', '[discount] >= 0 AND [discount] <= [total]'],
  ];
  for (const [table, name, expr] of checks) {
    try {
      await prisma.$executeRawUnsafe(`
        IF NOT EXISTS (SELECT 1 FROM sys.check_constraints WHERE name = '${name}')
          ALTER TABLE [${table}] WITH CHECK ADD CONSTRAINT [${name}] CHECK (${expr});
      `);
    } catch (e) {
      // Dữ liệu cũ vi phạm sẵn (vd. hóa đơn âm từ bản trước): vẫn cho máy chủ chạy, báo rõ để xử lý dữ liệu.
      log.error(`Chưa tạo được ràng buộc ${name} — bảng ${table} đang có dòng vi phạm (${expr}): ${(e as Error)?.message ?? e}`);
    }
  }

  // Dữ liệu cũ có lượt đã hoàn tất mà bệnh án chưa khóa: không sửa được (lượt đã đóng) cũng không bổ sung được (chưa khóa).
  try {
    await prisma.$executeRawUnsafe(`UPDATE [MedicalRecord] SET [locked] = 1 WHERE [locked] = 0 AND [visitId] IN (SELECT [id] FROM [Visit] WHERE [status] = 'COMPLETED')`);
  } catch (e) {
    log.warn(`Chưa khóa được bệnh án của các lượt đã hoàn tất: ${(e as Error)?.message ?? e}`);
  }
}
