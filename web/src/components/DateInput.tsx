import { App, DatePicker, DatePickerProps } from 'antd';
import dayjs from 'dayjs';
import customParseFormat from 'dayjs/plugin/customParseFormat';

dayjs.extend(customParseFormat);

/** Kiểu ngày hay gõ tay. Kiểu đầu dùng để hiển thị, các kiểu còn lại chỉ để đọc: 5/3/1990, 05-03-1990, 5.3.1990, 05031990. */
export const DATE_FORMATS = ['DD/MM/YYYY', 'D/M/YYYY', 'DD/M/YYYY', 'D/MM/YYYY', 'DD-MM-YYYY', 'D-M-YYYY', 'DD.MM.YYYY', 'D.M.YYYY', 'DDMMYYYY'];
const parse = (text: string) => DATE_FORMATS.map((f) => dayjs(text, f, true)).find((d) => d.isValid());

/** Ô chọn ngày cho phép gõ tay. DatePicker gặp ngày không đọc được thì lặng lẽ bỏ trống, nên ở đây báo cho người nhập biết. */
export default function DateInput(props: DatePickerProps) {
  const { message } = App.useApp();
  return (
    <DatePicker
      format={DATE_FORMATS}
      style={{ width: '100%' }}
      {...props}
      onBlur={(e, info) => {
        const text = ((e.target as HTMLInputElement).value ?? '').trim();
        const d = text ? parse(text) : undefined;
        if (text && !d) message.warning(`Chưa ghi nhận ngày "${text}". Nhập theo dạng 05/03/1990.`);
        else if (d && props.disabledDate?.(d, { type: 'date' })) message.warning(`Chưa ghi nhận ngày ${text}: nằm ngoài khoảng được chọn.`);
        props.onBlur?.(e, info);
      }}
    />
  );
}
