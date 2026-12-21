import axios, { AxiosError } from 'axios';

export interface AuthUser {
  accountId: number;
  role: 'PATIENT' | 'RECEPTIONIST' | 'DOCTOR' | 'PHARMACIST' | 'ADMIN';
  staffId?: number;
  doctorType?: 'EXAM' | 'LAB' | null;
  email: string;
  name: string;
}

/**
 * Phiên đăng nhập lưu trong sessionStorage: chỉ sống trong tab đang mở. Đóng tab, đóng trình duyệt
 * hoặc chạy lại start.bat (mở tab mới) thì về trang giới thiệu, chưa đăng nhập.
 */
const KEY = 'clinic.session';
localStorage.removeItem(KEY); // bỏ phiên kiểu cũ (lưu vĩnh viễn) còn sót trong trình duyệt

export interface Session {
  user: AuthUser;
  accessToken: string;
  refreshToken: string;
}

export const session = {
  get(): Session | null {
    try {
      return JSON.parse(sessionStorage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  },
  set(s: Session | null) {
    if (s) sessionStorage.setItem(KEY, JSON.stringify(s));
    else sessionStorage.removeItem(KEY);
    window.dispatchEvent(new Event('clinic-session'));
  },
};

export const api = axios.create({ baseURL: '/api' });

api.interceptors.request.use((config) => {
  const s = session.get();
  if (s) config.headers.Authorization = `Bearer ${s.accessToken}`;
  return config;
});

let refreshing: Promise<string | null> | null = null;
async function refresh(): Promise<string | null> {
  const s = session.get();
  if (!s) return null;
  try {
    const { data } = await axios.post('/api/auth/refresh', { refreshToken: s.refreshToken });
    session.set(data);
    return data.accessToken;
  } catch (e) {
    // Token vừa được thay ở nơi khác (đổi mật khẩu): dùng token mới, không xóa phiên vừa cấp.
    const cur = session.get();
    if (cur && cur.refreshToken !== s.refreshToken) return cur.accessToken;
    // Chỉ đăng xuất khi máy chủ từ chối token; mất mạng hoặc máy chủ đang khởi động lại thì giữ phiên.
    if ((e as AxiosError).response?.status === 401) session.set(null);
    return null;
  }
}

const NO_REFRESH = ['/auth/login', '/auth/refresh', '/auth/register', '/auth/otp', '/auth/boot'];

api.interceptors.response.use(
  (r) => r,
  async (error: AxiosError) => {
    const original: any = error.config;
    if (error.response?.status === 401 && !original._retry && !NO_REFRESH.some((p) => original.url?.startsWith(p))) {
      original._retry = true;
      refreshing ??= refresh().finally(() => (refreshing = null));
      const token = await refreshing;
      if (token) {
        original.headers.Authorization = `Bearer ${token}`;
        return api(original);
      }
    }
    return Promise.reject(error);
  },
);

/** Lấy thông báo lỗi tiếng Việt từ máy chủ. */
export function errorMessage(e: unknown): string {
  const err = e as AxiosError<any>;
  const m = err.response?.data?.message;
  if (Array.isArray(m)) return m.join('; ');
  if (typeof m === 'string') return m;
  if (err.response?.status === 403) return 'Bạn không có quyền thực hiện thao tác này';
  if (!err.response) return 'Không kết nối được máy chủ';
  return 'Đã có lỗi xảy ra';
}

/** Đọc message JSON khi request responseType: 'blob' trả lỗi HTTP. */
export async function blobErrorMessage(e: unknown): Promise<string> {
  const err = e as AxiosError<any>;
  const data = err.response?.data;
  if (data instanceof Blob) {
    try {
      const parsed = JSON.parse(await data.text());
      if (Array.isArray(parsed?.message)) return parsed.message.join('; ');
      if (typeof parsed?.message === 'string') return parsed.message;
    } catch {
      /* fallback xuống errorMessage */
    }
  }
  return errorMessage(e);
}

export const get = <T = any>(url: string, params?: any) => api.get<T>(url, { params }).then((r) => r.data);
export const post = <T = any>(url: string, body?: any) => api.post<T>(url, body).then((r) => r.data);
export const put = <T = any>(url: string, body?: any) => api.put<T>(url, body).then((r) => r.data);
export const del = <T = any>(url: string) => api.delete<T>(url).then((r) => r.data);

/** Mở tệp cần đăng nhập (kết quả cận lâm sàng) trong tab mới; tự thu hồi Blob URL tránh rò rỉ bộ nhớ. */
export async function openProtectedFile(url: string) {
  const r = await api.get(url, { responseType: 'blob' });
  const objectUrl = URL.createObjectURL(r.data);
  const win = window.open(objectUrl, '_blank');
  if (!win) {
    const a = document.createElement('a');
    a.href = objectUrl;
    a.download = url.split('/').pop() || 'ket-qua';
    a.click();
  }
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60_000);
}
