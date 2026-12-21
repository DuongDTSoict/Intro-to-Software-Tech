import type { Prisma } from '@prisma/client';

export type LockTable = 'Staff' | 'Room' | 'Patient' | 'Appointment' | 'Visit' | 'Invoice' | 'Prescription' | 'Medicine';

const ALLOWED_TABLES = new Set<string>(['Staff', 'Room', 'Patient', 'Appointment', 'Visit', 'Invoice', 'Prescription', 'Medicine']);

/**
 * Acquire a SQL Server row-level update lock (UPDLOCK, HOLDLOCK) held until transaction commit/rollback.
 * Global lock ordering to prevent deadlocks:
 *   Staff -> Room -> Patient -> Appointment -> Visit -> Invoice -> Prescription -> Medicine (ascending ID)
 */
export async function lockRow(tx: Prisma.TransactionClient, table: LockTable, id: number): Promise<void> {
  if (!ALLOWED_TABLES.has(table)) throw new Error(`Bảng khóa không hợp lệ: ${table}`);
  if (!Number.isInteger(id) || id <= 0) throw new Error(`ID khóa không hợp lệ: ${id}`);
  await tx.$queryRawUnsafe(`SELECT [id] FROM [${table}] WITH (UPDLOCK, HOLDLOCK) WHERE [id] = @P1`, id);
}

/** Lock multiple Medicine rows in deterministic ascending ID order to avoid deadlocks. */
export async function lockMedicines(tx: Prisma.TransactionClient, ids: number[]): Promise<void> {
  const uniqueSorted = [...new Set(ids.filter((x) => Number.isInteger(x) && x > 0))].sort((a, b) => a - b);
  for (const id of uniqueSorted) {
    await lockRow(tx, 'Medicine', id);
  }
}
