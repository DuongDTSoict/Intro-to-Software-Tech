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
  PATIENT_CANCEL_MIN_HOURS: 2,
  LATE_GRACE_MINUTES: 15,
  MAX_RX_DAYS: 30,
  MAX_RX_DAYS_CHRONIC: 90,
  MAX_FAILED_LOGINS: 5,
  LOCK_MINUTES: 15,
};

/** Nhóm bệnh mạn tính được kê đến 90 ngày (Thông tư 26/2025/TT-BYT) — danh sách rút gọn theo tiền tố ICD-10. */
export const CHRONIC_ICD_PREFIXES = ['E10', 'E11', 'E78', 'I10', 'I11', 'I25', 'J44', 'J45', 'N18', 'K21'];
