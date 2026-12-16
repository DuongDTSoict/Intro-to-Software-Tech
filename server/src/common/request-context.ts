import { AsyncLocalStorage } from 'async_hooks';

/** Ngữ cảnh của request đang xử lý, để nhật ký truy cập tự lấy IP mà không phải truyền qua từng hàm. */
const store = new AsyncLocalStorage<{ ip?: string }>();

/** IP người dùng: req.ip đã tính X-Forwarded-For khi request đến từ proxy tin cậy (ngrok chạy trên máy này). */
export function clientIp(req: { ip?: string; socket?: { remoteAddress?: string } }) {
  const ip = req.ip || req.socket?.remoteAddress;
  return ip ? ip.replace(/^::ffff:/, '') : undefined;
}

export function requestContextMiddleware(req: any, _res: any, next: () => void) {
  store.run({ ip: clientIp(req) }, next);
}

export function currentIp() {
  return store.getStore()?.ip;
}
