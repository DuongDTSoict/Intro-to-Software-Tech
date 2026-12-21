import * as fs from 'fs';
import * as path from 'path';

/** Parse .env content handling optional `export`, quotes, escapes, and inline `#` comments. */
export function parseEnvContent(content: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = rawLine.match(/^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!match) continue;
    const key = match[1];
    let val = match[2];

    if (val.startsWith('"')) {
      let parsed = '';
      let escaped = false;
      for (let i = 1; i < val.length; i++) {
        const ch = val[i];
        if (escaped) {
          if (ch === 'n') parsed += '\n';
          else if (ch === 'r') parsed += '\r';
          else if (ch === '"') parsed += ch;
          else parsed += '\\' + ch; // giữ nguyên như dotenv/Prisma CLI: "localhost\SQLEXPRESS"
          escaped = false;
        } else if (ch === '\\') {
          escaped = true;
        } else if (ch === '"') {
          break;
        } else {
          parsed += ch;
        }
      }
      out[key] = parsed;
    } else if (val.startsWith("'")) {
      const end = val.indexOf("'", 1);
      out[key] = end === -1 ? val.slice(1) : val.slice(1, end);
    } else {
      const hashIdx = val.search(/\s+#/);
      if (hashIdx !== -1) val = val.slice(0, hashIdx);
      else if (val.startsWith('#')) val = '';
      out[key] = val.trim();
    }
  }
  return out;
}

export function loadEnvFile(filePath = path.resolve(__dirname, '..', '..', '.env')): void {
  if (!fs.existsSync(filePath)) return;
  const parsed = parseEnvContent(fs.readFileSync(filePath, 'utf8'));
  for (const [k, v] of Object.entries(parsed)) {
    if (process.env[k] === undefined) process.env[k] = v;
  }
}
