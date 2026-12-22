process.env.TZ = 'Asia/Ho_Chi_Minh'; // giao diện hiện giờ theo máy người dùng: cố định để chạy ở đâu cũng như nhau
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const webRoot = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const ts = require('typescript');

const cacheDir = path.join(webRoot, 'node_modules', '.cache', 'clinic-web-test');
fs.mkdirSync(cacheDir, { recursive: true });

function loadTsModule(relSrcPath, outName) {
  const srcPath = path.join(webRoot, relSrcPath);
  const src = fs.readFileSync(srcPath, 'utf8');
  const transpiled = ts.transpileModule(src, {
    fileName: srcPath,
    compilerOptions: {
      module: ts.ModuleKind.ESNext,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const outPath = path.join(cacheDir, outName);
  fs.writeFileSync(outPath, transpiled.outputText, 'utf8');
  return import(pathToFileURL(outPath).href);
}

const { findTemplate, flagOf, refOf, suggestConclusion, toText } = await loadTsModule(
  'src/pages/doctor/labTemplates.ts',
  'labTemplates.mjs',
);
const { fmtDate, genderText, money, parseDose, patientLine, rxQuantity, rxUsageText, usageNote, viNum } = await loadTsModule(
  'src/format.ts',
  'format.mjs',
);

describe('Frontend Unit — labTemplates.ts', () => {
  it('findTemplate nhận diện đúng dịch vụ và trả null khi không khớp', () => {
    assert.ok(findTemplate('Tổng phân tích tế bào máu ngoại vi'));
    assert.ok(findTemplate('Nội soi tai mũi họng'));
    assert.equal(findTemplate('Dịch vụ lạ không mẫu'), null);
  });

  it('refOf phân biệt khoảng tham chiếu Nam / Nữ (HGB)', () => {
    const cbc = findTemplate('Công thức máu');
    const hgb = cbc.fields.find((f) => f.key === 'HGB');
    assert.deepEqual(refOf(hgb, 'NAM'), { min: 130, max: 170 });
    assert.deepEqual(refOf(hgb, 'NU'), { min: 120, max: 150 });
  });

  it('flagOf xử lý đúng rỗng/null/biên và phân cờ H/L/A', () => {
    const cbc = findTemplate('Công thức máu');
    const wbc = cbc.fields.find((f) => f.key === 'WBC');
    assert.equal(flagOf(wbc, undefined), null);
    assert.equal(flagOf(wbc, null), null);
    assert.equal(flagOf(wbc, ''), null);
    assert.equal(flagOf(wbc, 4), null);
    assert.equal(flagOf(wbc, 10), null);
    assert.equal(flagOf(wbc, 10.1), 'H');
    assert.equal(flagOf(wbc, 3.9), 'L');

    const flu = findTemplate('Test nhanh cúm A/B');
    const fluA = flu.fields.find((f) => f.key === 'A');
    assert.equal(flagOf(fluA, 'Âm tính'), null);
    assert.equal(flagOf(fluA, 'Dương tính'), 'A');
  });

  it('suggestConclusion và toText sinh chuỗi đúng cho bình thường và bất thường', () => {
    const crp = findTemplate('CRP định lượng');
    assert.equal(suggestConclusion(crp, { CRP: 2 }), crp.conclusions[0]);
    const abn = suggestConclusion(crp, { CRP: 12.5 });
    assert.match(abn, /tăng/);
    assert.match(toText(crp, { CRP: 12.5 }), /↑/);
  });
});

describe('Frontend Unit — format.ts', () => {
  it('rxQuantity quy đổi thuốc 1 liều và đa liều khớp backend', () => {
    assert.equal(rxQuantity(1, 2, 5), 10);
    assert.equal(rxQuantity(2, 2, 7, 120), 1);
    assert.equal(rxQuantity(2, 2, 31, 120), 2);
  });

  it('rxUsageText luôn giữ liều/lần khi bác sĩ gõ ghi chú tự do', () => {
    const item = {
      timesPerDay: 2,
      dosePerTime: 2,
      days: 7,
      usage: 'Xịt sau khi rửa mũi',
      medicine: { unit: 'lọ', doseUnit: 'nhát xịt' },
    };
    const text = rxUsageText(item);
    assert.match(text, /Ngày 2 lần, mỗi lần 2 nhát xịt/);
    assert.match(text, /Xịt sau khi rửa mũi/);
    assert.match(text, /7 ngày/);
  });

  it('money & genderText định dạng tiếng Việt', () => {
    assert.equal(money(150000), '150.000 đ');
    assert.equal(money(null), '0 đ');
    assert.equal(genderText('NAM'), 'Nam');
    assert.equal(genderText('NU'), 'Nữ');
    assert.equal(genderText('UNKNOWN'), '');
  });

  it('rxUsageText lấy liều từ số đã kê, không lấy từ câu chữ cũ trong cách dùng', () => {
    const it = (usage, o = {}) => rxUsageText({ timesPerDay: 3, dosePerTime: 2, days: 5, usage, medicine: { unit: 'gói' }, ...o });
    assert.equal(it('Ngày 2 lần, mỗi lần 1 gói'), 'Ngày 3 lần, mỗi lần 2 gói · 5 ngày');
    assert.equal(it('Ngày 2 lần, mỗi lần 1 Viên, sau ăn'), 'Ngày 3 lần, mỗi lần 2 gói (sau ăn) · 5 ngày');
    assert.equal(it('Ngày 2 lần sáng tối'), 'Ngày 3 lần, mỗi lần 2 gói (Ngày 2 lần sáng tối) · 5 ngày');
    assert.equal(it(null, { dosePerTime: 0.5, timesPerDay: 1 }), 'Ngày 1 lần, mỗi lần 0,5 gói · 5 ngày');
    assert.equal(usageNote('Ngày 1 lần, mỗi lần 2,5 ml (lắc kỹ)'), 'lắc kỹ');
  });

  it('parseDose đọc dấu phẩy và phân số; "1/2" viên không thành 12 viên', () => {
    const ok = { '0,5': 0.5, '0.5': 0.5, '1/2': 0.5, '3/4': 0.75, '1 1/2': 1.5, ' 2 ': 2, '1,': 1, '12': 12 };
    for (const [s, n] of Object.entries(ok)) assert.equal(parseDose(s), n, s);
    for (const s of ['', '1/', '1/0', 'nửa', '1 viên', '-1', '1,2,3', undefined]) assert.ok(Number.isNaN(parseDose(s)), String(s));
    assert.match(fs.readFileSync(path.join(webRoot, 'src/pages/doctor/Exam.tsx'), 'utf8'), /parser=\{parseDose\}/);
  });

  it('fmtDate: mốc giờ rạng sáng giờ Việt Nam không bị lùi một ngày', () => {
    assert.equal(fmtDate('2026-12-21T17:30:00.000Z'), '22/12/2026');
    assert.equal(fmtDate('2026-12-22T00:00:00.000Z'), '22/12/2026');
    assert.equal(fmtDate('2026-12-22'), '22/12/2026');
    assert.equal(fmtDate(null), '—');
  });

  it('viNum và patientLine: dấu phẩy thập phân, không để dấu chấm thừa khi thiếu thông tin', () => {
    assert.deepEqual([viNum(38.5), viNum(2), viNum(null)], ['38,5', '2', '—']);
    assert.equal(patientLine({ code: 'BN000001', gender: null, dob: null }), 'BN000001');
    assert.equal(patientLine({ code: 'BN000001', gender: 'NU', dob: null }), 'BN000001 · Nữ');
  });
});

describe('Frontend Unit — ô nhập số', () => {
  /** antd bỏ dấu phẩy nếu không khai báo decimalSeparator: gõ "38,5" thành 385, "0,5" viên thành 5 viên. */
  it('mọi ô InputNumber hoặc chỉ nhận số nguyên, hoặc hiểu dấu phẩy thập phân', () => {
    const bad = [];
    let seen = 0;
    for (const file of fs.readdirSync(path.join(webRoot, 'src'), { recursive: true }).filter((f) => f.endsWith('.tsx'))) {
      const src = fs.readFileSync(path.join(webRoot, 'src', file), 'utf8');
      for (const m of src.matchAll(/<InputNumber\b/g)) {
        seen++;
        const tag = src.slice(m.index, src.indexOf('/>', m.index));
        if (!/decimalSeparator=","/.test(tag) && !/precision=\{0\}/.test(tag)) bad.push(`${file}: ${tag.slice(0, 90)}`);
      }
    }
    assert.ok(seen >= 8, `chỉ thấy ${seen} ô`);
    assert.deepEqual(bad, []);
  });

  it('ô ngày đọc được các kiểu gõ tay thường gặp (một định dạng duy nhất thì gõ 5/3/1990 bị xóa trắng, hồ sơ mất ngày sinh)', async () => {
    const src = fs.readFileSync(path.join(webRoot, 'src/components/DateInput.tsx'), 'utf8');
    const formats = [.../DATE_FORMATS = \[([^\]]+)\]/.exec(src)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
    const dayjs = require('dayjs');
    dayjs.extend(require('dayjs/plugin/customParseFormat'));
    const read = (s) => formats.map((f) => dayjs(s, f, true)).find((d) => d.isValid())?.format('YYYY-MM-DD') ?? null;
    for (const s of ['05/03/1990', '5/3/1990', '05/3/1990', '5/03/1990', '05-03-1990', '5.3.1990', '05031990']) assert.equal(read(s), '1990-03-05', s);
    for (const s of ['31/02/1990', '05/03/90', '1990', 'abc']) assert.equal(read(s), null, s);
    const single = fs.readdirSync(path.join(webRoot, 'src'), { recursive: true }).filter((f) => f.endsWith('.tsx') && /format="[^"]*DD\/MM\/YYYY"/.test(fs.readFileSync(path.join(webRoot, 'src', f), 'utf8')));
    assert.deepEqual(single, []);
  });

  it('bấm trượt ra ngoài hộp thoại không đóng form đang nhập dở', () => {
    assert.match(fs.readFileSync(path.join(webRoot, 'src/main.tsx'), 'utf8'), /modal=\{\{ mask: \{ closable: false \} \}\}/);
  });

  it('ô số lượng của kho hiểu dấu chấm hàng nghìn (InputNumber trần đọc "1.000" thành 1)', () => {
    const read = (f) => fs.readFileSync(path.join(webRoot, 'src', f), 'utf8');
    const stock = read('pages/pharmacy/Stock.tsx');
    assert.ok(!/<InputNumber\b/.test(stock));
    assert.equal((stock.match(/<CountInput\b/g) ?? []).length, 2);
    assert.match(read('pages/admin/Catalog.tsx'), /name="minStock"[^\n]*<CountInput/);
  });
});
