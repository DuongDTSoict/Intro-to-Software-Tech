import { Tag } from 'antd';

type Label = [string, string];

export const APPT_STATUS: Record<string, Label> = {
  BOOKED: ['Đã đặt', 'blue'],
  CHECKED_IN: ['Đã tiếp nhận', 'green'],
  CANCELLED: ['Đã hủy', 'default'],
  NO_SHOW: ['Không đến', 'orange'],
};

export const VISIT_STATUS: Record<string, Label> = {
  WAITING: ['Chờ khám', 'blue'],
  IN_EXAM: ['Đang khám', 'geekblue'],
  AWAITING_LAB_PAYMENT: ['Chờ thu phí CLS', 'gold'],
  AWAITING_RESULTS: ['Chờ kết quả', 'purple'],
  AWAITING_PAYMENT: ['Chờ thanh toán', 'gold'],
  AWAITING_DISPENSE: ['Chờ phát thuốc', 'cyan'],
  COMPLETED: ['Hoàn tất', 'green'],
  CANCELLED: ['Đã hủy', 'default'],
};

export const LAB_STATUS: Record<string, Label> = {
  PENDING_PAYMENT: ['Chờ thu tiền', 'gold'],
  PAID: ['Chờ thực hiện', 'blue'],
  DONE: ['Có kết quả', 'green'],
  CANCELLED: ['Đã hủy', 'default'],
};

export const INVOICE_STATUS: Record<string, Label> = {
  PENDING: ['Chờ thu', 'gold'],
  PAID: ['Đã thu', 'green'],
  CANCELLED: ['Đã hủy', 'default'],
  REFUNDED: ['Đã hoàn tiền', 'red'],
};

export const RX_STATUS: Record<string, Label> = {
  DRAFT: ['Chưa thu tiền', 'default'],
  PAID: ['Chờ phát', 'cyan'],
  DISPENSED: ['Đã phát', 'green'],
  NOT_PURCHASED: ['Không mua tại PK', 'default'],
};

export const PRIORITY: Record<number, Label> = {
  0: ['Ưu tiên', 'red'],
  1: ['Quay lại sau CLS', 'magenta'],
  2: ['Có hẹn', 'blue'],
  3: ['Đến trực tiếp', 'default'],
  // Tạm hoãn: mức cũ + 10 (khớp DEFERRED_OFFSET ở máy chủ).
  10: ['Tạm hoãn', 'orange'],
  11: ['Tạm hoãn', 'orange'],
  12: ['Tạm hoãn', 'orange'],
  13: ['Tạm hoãn', 'orange'],
};
export const isDeferred = (priority: number) => priority >= 10;

export const ROLE: Record<string, string> = {
  PATIENT: 'Bệnh nhân',
  RECEPTIONIST: 'Lễ tân',
  DOCTOR: 'Bác sĩ',
  PHARMACIST: 'Dược sĩ',
  ADMIN: 'Quản trị viên',
};

export const SERVICE_TYPE: Record<string, string> = { EXAM: 'Khám', LAB: 'Xét nghiệm, thăm dò', IMAGING: 'Nội soi, chẩn đoán hình ảnh' };
export const INVOICE_TYPE: Record<string, string> = { LAB: 'Cận lâm sàng', FINAL: 'Cuối lượt' };

export function StatusTag({ map, value }: { map: Record<string | number, Label>; value: string | number }) {
  const [text, color] = map[value] ?? [String(value), 'default'];
  return <Tag color={color}>{text}</Tag>;
}
