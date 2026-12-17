/** Mẫu phiếu kết quả cận lâm sàng: mỗi dịch vụ có sẵn danh sách chỉ số, đơn vị, khoảng tham chiếu. */

export type Range = { min?: number; max?: number };
export type NumField = {
  kind: 'num';
  key: string;
  label: string;
  unit: string;
  ref: Range | { NAM: Range; NU: Range };
  step?: number;
  normal: number | { NAM: number; NU: number }; // giá trị bình thường để điền nhanh
};
export type ChoiceField = { kind: 'choice'; key: string; label: string; options: string[]; normal: string };
export type Field = NumField | ChoiceField;
export type LabTemplate = { fields: Field[]; conclusions: string[]; imaging?: boolean };

const TEMPLATES: { match: RegExp; tpl: LabTemplate }[] = [
  {
    match: /tế bào máu|công thức máu/i,
    tpl: {
      fields: [
        { kind: 'num', key: 'WBC', label: 'Bạch cầu (WBC)', unit: 'G/L', ref: { min: 4, max: 10 }, step: 0.1, normal: 7.2 },
        { kind: 'num', key: 'NEU', label: 'Bạch cầu trung tính (NEU%)', unit: '%', ref: { min: 40, max: 75 }, step: 0.1, normal: 58 },
        { kind: 'num', key: 'LYM', label: 'Bạch cầu lympho (LYM%)', unit: '%', ref: { min: 20, max: 40 }, step: 0.1, normal: 31 },
        { kind: 'num', key: 'RBC', label: 'Hồng cầu (RBC)', unit: 'T/L', ref: { NAM: { min: 4.2, max: 5.4 }, NU: { min: 3.8, max: 5.0 } }, step: 0.01, normal: { NAM: 4.8, NU: 4.4 } },
        { kind: 'num', key: 'HGB', label: 'Huyết sắc tố (HGB)', unit: 'g/L', ref: { NAM: { min: 130, max: 170 }, NU: { min: 120, max: 150 } }, normal: { NAM: 148, NU: 132 } },
        { kind: 'num', key: 'HCT', label: 'Hematocrit (HCT)', unit: '%', ref: { NAM: { min: 40, max: 50 }, NU: { min: 36, max: 46 } }, step: 0.1, normal: { NAM: 44, NU: 40 } },
        { kind: 'num', key: 'MCV', label: 'Thể tích TB hồng cầu (MCV)', unit: 'fL', ref: { min: 80, max: 100 }, step: 0.1, normal: 89 },
        { kind: 'num', key: 'PLT', label: 'Tiểu cầu (PLT)', unit: 'G/L', ref: { min: 150, max: 400 }, normal: 265 },
      ],
      conclusions: ['Công thức máu trong giới hạn bình thường.', 'Bạch cầu tăng, gợi ý tình trạng nhiễm khuẩn.', 'Thiếu máu nhẹ.', 'Tiểu cầu giảm, đề nghị theo dõi.'],
    },
  },
  {
    match: /crp/i,
    tpl: {
      fields: [{ kind: 'num', key: 'CRP', label: 'CRP định lượng', unit: 'mg/L', ref: { max: 5 }, step: 0.1, normal: 2.1 }],
      conclusions: ['CRP trong giới hạn bình thường.', 'CRP tăng, phù hợp tình trạng viêm nhiễm khuẩn.', 'CRP tăng nhẹ, theo dõi.'],
    },
  },
  {
    match: /thính lực/i,
    tpl: {
      fields: [
        { kind: 'num', key: 'R', label: 'Tai phải - ngưỡng nghe trung bình', unit: 'dB', ref: { max: 25 }, normal: 15 },
        { kind: 'num', key: 'L', label: 'Tai trái - ngưỡng nghe trung bình', unit: 'dB', ref: { max: 25 }, normal: 18 },
        { kind: 'choice', key: 'TYPE', label: 'Kiểu nghe kém', options: ['Không nghe kém', 'Nghe kém dẫn truyền', 'Nghe kém tiếp nhận', 'Nghe kém hỗn hợp'], normal: 'Không nghe kém' },
      ],
      conclusions: ['Thính lực hai tai trong giới hạn bình thường.', 'Nghe kém dẫn truyền mức độ nhẹ.', 'Nghe kém tiếp nhận hai tai mức độ trung bình.', 'Nghe kém hỗn hợp, đề nghị đo nhĩ lượng.'],
    },
  },
  {
    match: /nhĩ lượng/i,
    tpl: {
      fields: [
        { kind: 'choice', key: 'R', label: 'Tai phải', options: ['Type A', 'Type As', 'Type Ad', 'Type B (đường thẳng)', 'Type C (áp lực âm)'], normal: 'Type A' },
        { kind: 'choice', key: 'L', label: 'Tai trái', options: ['Type A', 'Type As', 'Type Ad', 'Type B (đường thẳng)', 'Type C (áp lực âm)'], normal: 'Type A' },
      ],
      conclusions: ['Nhĩ lượng hai tai bình thường (type A).', 'Nhĩ lượng type B, phù hợp ứ dịch tai giữa.', 'Nhĩ lượng type C, rối loạn chức năng vòi nhĩ.'],
    },
  },
  {
    match: /cúm/i,
    tpl: {
      fields: [
        { kind: 'choice', key: 'A', label: 'Cúm A', options: ['Âm tính', 'Dương tính'], normal: 'Âm tính' },
        { kind: 'choice', key: 'B', label: 'Cúm B', options: ['Âm tính', 'Dương tính'], normal: 'Âm tính' },
      ],
      conclusions: ['Test nhanh cúm A/B âm tính.', 'Dương tính cúm A.', 'Dương tính cúm B.'],
    },
  },
  {
    match: /nội soi/i,
    tpl: {
      imaging: true,
      fields: [
        { kind: 'choice', key: 'TAI', label: 'Tai', options: ['Ống tai sạch, màng nhĩ sáng bóng', 'Nút ráy tai', 'Màng nhĩ phải sung huyết, phồng', 'Màng nhĩ trái sung huyết, phồng', 'Màng nhĩ lõm, có dịch sau màng nhĩ', 'Thủng màng nhĩ'], normal: 'Ống tai sạch, màng nhĩ sáng bóng' },
        { kind: 'choice', key: 'MUI', label: 'Mũi', options: ['Niêm mạc hồng, khe giữa sạch', 'Niêm mạc phù nề, mủ đặc khe giữa', 'Niêm mạc nhợt, cuốn dưới phù nề, dịch trong', 'Polyp độ II khe giữa hai bên', 'Vách ngăn vẹo sang trái', 'Vách ngăn vẹo sang phải'], normal: 'Niêm mạc hồng, khe giữa sạch' },
        { kind: 'choice', key: 'HONG', label: 'Vòm - họng', options: ['Họng sạch, amidan không to', 'Thành sau họng đỏ, nhiều tổ chức lympho', 'Amidan sưng đỏ, có hốc mủ', 'VA quá phát che 2/3 cửa mũi sau'], normal: 'Họng sạch, amidan không to' },
        { kind: 'choice', key: 'TQ', label: 'Thanh quản', options: ['Dây thanh di động tốt, đóng kín', 'Dây thanh nề đỏ, đóng không kín', 'Hạt xơ 1/3 trước - giữa hai dây thanh', 'Sụn phễu và vùng liên phễu phù nề, đỏ'], normal: 'Dây thanh di động tốt, đóng kín' },
      ],
      conclusions: ['Nội soi tai mũi họng chưa phát hiện bất thường.', 'Hình ảnh viêm mũi xoang.', 'Hình ảnh viêm amidan.', 'Hình ảnh viêm tai giữa.', 'Hình ảnh trào ngược họng thanh quản.'],
    },
  },
  {
    match: /x-?quang|xquang/i,
    tpl: {
      imaging: true,
      fields: [
        { kind: 'choice', key: 'HAM', label: 'Xoang hàm', options: ['Sáng, thành xoang rõ', 'Mờ đều hai bên', 'Mờ xoang hàm phải', 'Mờ xoang hàm trái', 'Có mức nước - hơi'], normal: 'Sáng, thành xoang rõ' },
        { kind: 'choice', key: 'TRAN', label: 'Xoang trán', options: ['Sáng', 'Mờ'], normal: 'Sáng' },
        { kind: 'choice', key: 'SANG', label: 'Xoang sàng', options: ['Sáng', 'Mờ nhẹ', 'Mờ'], normal: 'Sáng' },
        { kind: 'choice', key: 'VN', label: 'Vách ngăn', options: ['Thẳng', 'Vẹo sang trái', 'Vẹo sang phải'], normal: 'Thẳng' },
      ],
      conclusions: ['Các xoang sáng, chưa thấy bất thường.', 'Hình ảnh viêm xoang hàm hai bên.', 'Viêm đa xoang.', 'Vẹo vách ngăn mũi.'],
    },
  },
];

export function findTemplate(serviceName: string): LabTemplate | null {
  return TEMPLATES.find((t) => t.match.test(serviceName))?.tpl ?? null;
}

const g = (gender?: string) => (gender === 'NU' ? 'NU' : 'NAM');
export const refOf = (f: NumField, gender?: string): Range => ('NAM' in f.ref ? f.ref[g(gender)] : f.ref);
export const normalOf = (f: Field, gender?: string) => (f.kind === 'num' && typeof f.normal === 'object' ? f.normal[g(gender)] : f.normal);

const num = (n: number) => String(n).replace('.', ',');
export function refText(r: Range) {
  if (r.min != null && r.max != null) return `${num(r.min)} – ${num(r.max)}`;
  if (r.max != null) return `< ${num(r.max)}`;
  if (r.min != null) return `> ${num(r.min)}`;
  return '';
}

/** 'H' cao, 'L' thấp, 'A' bất thường (định tính), null bình thường / chưa nhập. */
export function flagOf(f: Field, v: unknown, gender?: string): 'H' | 'L' | 'A' | null {
  if (v === undefined || v === null || v === '') return null;
  if (f.kind === 'choice') return v === f.normal || v === f.options[0] ? null : 'A';
  const r = refOf(f, gender);
  const n = Number(v);
  if (r.max != null && n > r.max) return 'H';
  if (r.min != null && n < r.min) return 'L';
  return null;
}

export const FLAG_TEXT = { H: 'Cao', L: 'Thấp', A: 'Bất thường' } as const;

/** Ghép thành văn bản lưu vào phiếu (giữ định dạng cũ: mỗi chỉ số một dòng). */
export function toText(tpl: LabTemplate, values: Record<string, unknown>, gender?: string) {
  return tpl.fields
    .filter((f) => values[f.key] !== undefined && values[f.key] !== null && values[f.key] !== '')
    .map((f) => {
      const v = values[f.key];
      const flag = flagOf(f, v, gender);
      if (f.kind === 'choice') return `${f.label}: ${v}`;
      const ref = refText(refOf(f, gender));
      return `${f.label}: ${num(Number(v))}${f.unit ? ' ' + f.unit : ''}${ref ? ` (${ref})` : ''}${flag ? (flag === 'H' ? ' ↑' : ' ↓') : ''}`;
    })
    .join('\n');
}

/** Gợi ý kết luận từ các chỉ số bất thường. */
export function suggestConclusion(tpl: LabTemplate, values: Record<string, unknown>, gender?: string) {
  const filled = tpl.fields.filter((f) => values[f.key] !== undefined && values[f.key] !== null && values[f.key] !== '');
  if (!filled.length) return '';
  const abn = filled
    .map((f) => ({ f, flag: flagOf(f, values[f.key], gender) }))
    .filter((x) => x.flag)
    .map(({ f, flag }) =>
      f.kind === 'choice' ? `${f.label.toLowerCase()}: ${String(values[f.key]).toLowerCase()}` : `${f.label} ${flag === 'H' ? 'tăng' : 'giảm'} (${num(Number(values[f.key]))} ${f.unit})`.replace(/ \)/, ')'),
    );
  if (!abn.length) return tpl.conclusions[0];
  const s = abn.join('; ');
  return s.charAt(0).toUpperCase() + s.slice(1) + '.';
}
