import { InputNumber, InputNumberProps } from 'antd';

/** Thêm dấu chấm phân cách hàng nghìn: 90000 → "90.000". */
export const formatThousands = (v?: string | number | null) => (v === undefined || v === null || v === '' ? '' : `${v}`.replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.'));
/** Bỏ dấu chấm (và mọi ký tự không phải số) để lấy lại giá trị: "90.000" → 90000. */
export const parseThousands = (v?: string) => {
  const digits = (v ?? '').replace(/\D/g, '');
  return digits === '' ? (null as unknown as number) : Number(digits);
};

/**
 * Ô nhập số tiền (đồng): hiện dấu chấm hàng nghìn khi gõ (90.000) và đơn vị "đ" ở cuối,
 * giá trị gửi lên máy chủ vẫn là số nguyên (90000).
 */
export default function MoneyInput(props: InputNumberProps<number>) {
  return (
    <InputNumber<number>
      min={0}
      precision={0}
      formatter={formatThousands}
      parser={parseThousands}
      suffix="đ"
      inputMode="numeric"
      style={{ width: '100%' }}
      {...props}
    />
  );
}

/** Ô nhập số lượng nguyên: hiện và hiểu dấu chấm hàng nghìn. InputNumber trần đọc "1.000" thành 1. */
export function CountInput(props: InputNumberProps<number>) {
  return <MoneyInput suffix={undefined} {...props} />;
}
