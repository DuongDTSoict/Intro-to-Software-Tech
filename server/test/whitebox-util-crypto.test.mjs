import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const {
  dateOnly,
  dateToStr,
  escapeHtml,
  fromMinutes,
  localDayEndExclusive,
  localDayStart,
  nonNegInt,
  posInt,
  required,
  rxQuantity,
  slotDateTime,
  toInt,
  toMinutes,
} = require('../dist/common/util.js');
const {
  decryptBuffer,
  decryptText,
  encryptBuffer,
  encryptText,
} = require('../dist/common/crypto.js');

process.env.DATA_KEY = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';

describe('White-box (CFG) — util.ts', () => {
  it('dateOnly / parseYmd chấp nhận ngày hợp lệ và năm nhuận', () => {
    const d1 = dateOnly('2024-02-29');
    assert.equal(dateToStr(d1), '2024-02-29');
    assert.equal(d1.getUTCHours(), 0);
    const d2 = dateOnly('2026-12-20');
    assert.equal(dateToStr(d2), '2026-12-20');
  });

  it('dateOnly / parseYmd từ chối sai định dạng hoặc ngày không tồn tại', () => {
    for (const bad of ['', '2026/12/20', '2026-13-01', '2026-02-29', '2026-02-31', '2026-04-31', '2026-99-99']) {
      assert.throws(() => dateOnly(bad), /Ngày không/, `Phải báo lỗi với "${bad}"`);
    }
  });

  it('localDayStart / localDayEndExclusive bao đúng 1 ngày cục bộ', () => {
    const start = localDayStart('2026-12-20');
    const end = localDayEndExclusive('2026-12-20');
    assert.equal(start.getFullYear(), 2026);
    assert.equal(start.getMonth(), 11);
    assert.equal(start.getDate(), 20);
    assert.equal(start.getHours(), 0);
    assert.equal(end.getTime() - start.getTime(), 86400_000);
  });

  it('toMinutes / fromMinutes / slotDateTime chuyển đổi khứ hồi chính xác', () => {
    assert.equal(toMinutes('00:00'), 0);
    assert.equal(toMinutes('07:30'), 450);
    assert.equal(toMinutes('23:45'), 1425);
    assert.equal(fromMinutes(0), '00:00');
    assert.equal(fromMinutes(450), '07:30');
    assert.equal(fromMinutes(1425), '23:45');
    const dt = slotDateTime('2026-12-20', '08:15');
    assert.equal(dt.getHours(), 8);
    assert.equal(dt.getMinutes(), 15);
  });

  it('required() xử lý null, undefined, chuỗi rỗng/khoảng trắng và giá trị hợp lệ', () => {
    assert.equal(required('ok', 'err'), 'ok');
    assert.equal(required(0, 'err'), 0);
    assert.throws(() => required(undefined, 'Thiếu'), /Thiếu/);
    assert.throws(() => required(null, 'Thiếu'), /Thiếu/);
    assert.throws(() => required('   ', 'Thiếu'), /Thiếu/);
  });

  it('toInt / nonNegInt / posInt bao phủ mọi nhánh biên', () => {
    assert.equal(toInt(-3, 'x'), -3);
    assert.throws(() => toInt(1.5, 'x'));
    assert.throws(() => toInt(NaN, 'x'));

    assert.equal(nonNegInt(0, 'Giá'), 0);
    assert.equal(nonNegInt('15', 'Giá'), 15);
    assert.throws(() => nonNegInt(-1, 'Giá'));
    assert.throws(() => nonNegInt(1.2, 'Giá'));
    assert.throws(() => nonNegInt(Infinity, 'Giá'));

    assert.equal(posInt(1, 'SL'), 1);
    assert.throws(() => posInt(0, 'SL'));
    assert.throws(() => posInt(-5, 'SL'));
    assert.throws(() => posInt(2.5, 'SL'));
  });

  it('rxQuantity() xử lý thuốc 1 liều, thuốc đa liều và sai số dấu phẩy động (epsilon)', () => {
    assert.equal(rxQuantity(1, 2, 5), 10);
    assert.equal(rxQuantity(1, 2, 5, null), 10);
    assert.equal(rxQuantity(1, 2, 5, 0), 10);
    assert.equal(rxQuantity(2, 2, 7, 120), 1); // 28 / 120 -> 1 lọ
    assert.equal(rxQuantity(2, 2, 31, 120), 2); // 124 / 120 -> 2 lọ
    assert.equal(rxQuantity(0.1, 3, 10, 3), 1); // 3.0000000000000004 / 3 - 1e-9 -> 1
    assert.equal(rxQuantity(0, 0, 0, 10), 1); // sàn tối thiểu 1
  });

  it('escapeHtml() chặn đủ 5 ký tự nguy hiểm XSS', () => {
    const raw = `<script>alert("xss" & '1')</script>`;
    assert.equal(
      escapeHtml(raw),
      '&lt;script&gt;alert(&quot;xss&quot; &amp; &#39;1&#39;)&lt;/script&gt;',
    );
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
  });
});

describe('White-box (CFG) — crypto.ts', () => {
  it('encryptText / decryptText mã hóa AES-256-GCM và bỏ qua rỗng/đã mã hóa', () => {
    assert.equal(encryptText(null), null);
    assert.equal(encryptText(''), null);
    const enc = encryptText('001200012345');
    assert.ok(enc.startsWith('enc:v1:'));
    assert.equal(encryptText(enc), enc); // không mã hóa 2 lần
    assert.equal(decryptText(enc), '001200012345');
    assert.equal(decryptText('plain-text'), 'plain-text');
    assert.equal(decryptText('enc:v1:bad:bad:bad'), '[không giải mã được]');
  });

  it('encryptBuffer / decryptBuffer khứ hồi và giữ nguyên tệp cũ không có header ENC1', () => {
    const plain = Buffer.from('Ket qua noi soi tai mui hong');
    const enc = encryptBuffer(plain);
    assert.equal(enc.subarray(0, 4).toString('ascii'), 'ENC1');
    assert.deepEqual(decryptBuffer(enc), plain);

    const legacy = Buffer.from('legacy-raw-bytes');
    assert.deepEqual(decryptBuffer(legacy), legacy);

    const tampered = Buffer.from(enc);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => decryptBuffer(tampered));
  });
});
