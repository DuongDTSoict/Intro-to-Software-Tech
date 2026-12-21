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
const { genderText, money, rxQuantity, rxUsageText } = await loadTsModule(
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
});
