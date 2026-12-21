import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const selfFile = fileURLToPath(import.meta.url);
const __dirname = path.dirname(selfFile);
const repoRoot = path.resolve(__dirname, '..', '..');
const targets = [
  path.join(repoRoot, 'server', 'src'),
  path.join(repoRoot, 'server', 'prisma'),
  path.join(repoRoot, 'server', 'scripts'),
  path.join(repoRoot, 'server', 'test'),
  path.join(repoRoot, 'web', 'src'),
  path.join(repoRoot, 'web', 'test'),
];

const RULES = [
  {
    name: 'mojibake',
    message: 'Phát hiện chuỗi tiếng Việt lỗi mã hóa (mojibake)',
    regex: /Ã[¡£©ª¬­³´¹º€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]|Ä[‘’“”]|Æ[°¡¯]|á[»º¼½¾]|â€|Â·|\uFFFD/,
  },
  {
    name: 'debugger',
    message: 'Còn sót câu lệnh debugger',
    regex: /\bdebugger\b/,
  },
  {
    name: 'default-secret',
    message: 'Còn sót secret mẫu mặc định trong mã nguồn',
    regex: /doi-chuoi-bi-mat|MOCK_VNPAY_SECRET|dev-data-key-chi-dung-khi-phat-trien/,
  },
  {
    name: 'dom-remove-event-target',
    message: 'Gọi trực tiếp e.currentTarget.remove() lên DOM do React quản lý',
    ext: ['.tsx', '.jsx'],
    regex: /currentTarget\.remove\s*\(/,
  },
  {
    name: 'dangerous-html',
    message: 'Sử dụng API HTML không an toàn tiềm ẩn nguy cơ XSS',
    regex: /dangerouslySetInnerHTML|\binnerHTML\b|\bouterHTML\b|\bdocument\.write\s*\(/,
  },
];

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(ts|tsx|js|jsx|mjs|cjs)$/.test(entry.name)) out.push(full);
  }
  return out;
}

let errors = 0;
let filesScanned = 0;

for (const dir of targets) {
  for (const file of walk(dir)) {
    if (path.resolve(file) === path.resolve(selfFile)) continue;
    filesScanned++;
    const ext = path.extname(file);
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const rule of RULES) {
        if (rule.ext && !rule.ext.includes(ext)) continue;
        if (rule.regex.test(line)) {
          errors++;
          const rel = path.relative(repoRoot, file);
          console.error(`[${rule.name}] ${rel}:${i + 1} — ${rule.message}`);
        }
      }
    }
  }
}

if (errors > 0) {
  console.error(`Lint check THẤT BẠI: ${errors} vi phạm trên ${filesScanned} tệp.`);
  process.exit(1);
}
console.log(`Lint check ĐẠT: 0 vi phạm trên ${filesScanned} tệp.`);
