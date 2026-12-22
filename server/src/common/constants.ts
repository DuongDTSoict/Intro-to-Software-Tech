export const Role = {
  PATIENT: 'PATIENT',
  RECEPTIONIST: 'RECEPTIONIST',
  DOCTOR: 'DOCTOR',
  PHARMACIST: 'PHARMACIST',
  ADMIN: 'ADMIN',
} as const;
export type RoleName = (typeof Role)[keyof typeof Role];

export const ApptStatus = {
  BOOKED: 'BOOKED',
  CHECKED_IN: 'CHECKED_IN',
  CANCELLED: 'CANCELLED',
  NO_SHOW: 'NO_SHOW',
} as const;

export const VisitStatus = {
  WAITING: 'WAITING',
  IN_EXAM: 'IN_EXAM',
  AWAITING_LAB_PAYMENT: 'AWAITING_LAB_PAYMENT',
  AWAITING_RESULTS: 'AWAITING_RESULTS',
  AWAITING_PAYMENT: 'AWAITING_PAYMENT',
  AWAITING_DISPENSE: 'AWAITING_DISPENSE',
  COMPLETED: 'COMPLETED',
  CANCELLED: 'CANCELLED',
} as const;

/** Thứ tự gọi (quy tắc đặt lịch 5): số nhỏ được gọi trước. */
export const Priority = {
  EMERGENCY: 0,
  BACK_FROM_LAB: 1,
  APPOINTMENT: 2,
  WALK_IN: 3,
} as const;

/** Tạm hoãn (bệnh nhân đang ra ngoài): cộng thêm vào mức ưu tiên cũ, nên xếp cuối và trả lại đúng mức cũ khi được gọi vào. */
export const DEFERRED_OFFSET = 10;
export const isDeferred = (priority: number) => priority >= DEFERRED_OFFSET;

export const LabStatus = {
  PENDING_PAYMENT: 'PENDING_PAYMENT',
  PAID: 'PAID',
  DONE: 'DONE',
  CANCELLED: 'CANCELLED',
} as const;

export const InvoiceStatus = {
  PENDING: 'PENDING',
  PAID: 'PAID',
  CANCELLED: 'CANCELLED',
  REFUNDED: 'REFUNDED',
} as const;

/** Các con số mặc định trong phần "Quy tắc nghiệp vụ". */
export const Rules = {
  SLOT_MINUTES: 15,
  PATIENT_CANCEL_MIN_HOURS: 1,
  LATE_GRACE_MINUTES: 15,
  MAX_RX_DAYS: 30,
  MAX_RX_DAYS_CHRONIC: 90,
  MAX_FAILED_LOGINS: 5,
  LOCK_MINUTES: 15,
};

/** Nhóm bệnh mạn tính được kê đến 90 ngày (Thông tư 26/2025/TT-BYT) — danh sách rút gọn theo tiền tố ICD-10. */
export const CHRONIC_ICD_PREFIXES = ['J30', 'J31', 'J32', 'J33', 'J35', 'J37', 'H65.2', 'H65.3', 'H66.1', 'H66.2', 'H66.3', 'H90', 'H93.1', 'K21'];
