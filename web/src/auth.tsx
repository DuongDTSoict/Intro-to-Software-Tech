import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AuthUser, post, session, Session } from './api';

interface AuthCtx {
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (body: any) => Promise<AuthUser>;
  logout: () => void;
  idleCountdown: number | null;
  staySignedIn: () => void;
}

const Ctx = createContext<AuthCtx>(null!);
const STAFF_IDLE_MS = 30 * 60 * 1000;
const IDLE_WARN_MS = 2 * 60 * 1000;
const LAST_ACTIVE = 'clinic.lastActive';
const touch = () => sessionStorage.setItem(LAST_ACTIVE, String(Date.now()));

/** Tải lại trang (F5) sau hơn 30 phút không thao tác thì nhân viên phải đăng nhập lại. */
function restoreUser(): AuthUser | null {
  const s = session.get();
  if (!s) return null;
  if (s.user.role !== 'PATIENT') {
    const last = Number(sessionStorage.getItem(LAST_ACTIVE) ?? 0);
    if (!last || Date.now() - last > STAFF_IDLE_MS) {
      session.set(null);
      return null;
    }
  }
  return s.user;
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<AuthUser | null>(restoreUser);
  const [idleCountdown, setIdleCountdown] = useState<number | null>(null);
  const idleCountdownRef = useRef<number | null>(null);
  const warnTimerRef = useRef<number | undefined>(undefined);
  const tickTimerRef = useRef<number | undefined>(undefined);
  const lastActiveRef = useRef(Date.now());

  useEffect(() => {
    idleCountdownRef.current = idleCountdown;
  }, [idleCountdown]);

  const logout = useCallback(() => {
    window.clearTimeout(warnTimerRef.current);
    window.clearInterval(tickTimerRef.current);
    idleCountdownRef.current = null;
    setIdleCountdown(null);
    sessionStorage.removeItem(LAST_ACTIVE);
    session.set(null);
  }, []);

  const clearIdleTimers = useCallback(() => {
    window.clearTimeout(warnTimerRef.current);
    window.clearInterval(tickTimerRef.current);
    warnTimerRef.current = undefined;
    tickTimerRef.current = undefined;
  }, []);

  const scheduleIdleWarning = useCallback(() => {
    clearIdleTimers();
    warnTimerRef.current = window.setTimeout(() => {
      const deadline = Date.now() + IDLE_WARN_MS;
      const update = () => {
        const left = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
        idleCountdownRef.current = left;
        setIdleCountdown(left);
        if (left <= 0) {
          clearIdleTimers();
          logout();
        }
      };
      update();
      tickTimerRef.current = window.setInterval(update, 1000);
    }, STAFF_IDLE_MS - IDLE_WARN_MS);
  }, [clearIdleTimers, logout]);

  const staySignedIn = useCallback(() => {
    touch();
    lastActiveRef.current = Date.now();
    idleCountdownRef.current = null;
    setIdleCountdown(null);
    scheduleIdleWarning();
  }, [scheduleIdleWarning]);

  useEffect(() => {
    const sync = () => {
      const next = session.get()?.user ?? null;
      setUser((prev) =>
        prev &&
        next &&
        prev.accountId === next.accountId &&
        prev.role === next.role &&
        prev.name === next.name &&
        prev.doctorType === next.doctorType &&
        prev.staffId === next.staffId
          ? prev
          : next,
      );
    };
    window.addEventListener('clinic-session', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('clinic-session', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // Nhân viên cảnh báo ở phút 28 và tự đăng xuất sau 30 phút không thao tác.
  // Phụ thuộc vào [accountId, role] để việc refresh JWT định kỳ KHÔNG reset bộ đếm hoặc đóng băng modal cảnh báo.
  const accountId = user?.accountId;
  const userRole = user?.role;
  useEffect(() => {
    if (!accountId || !userRole || userRole === 'PATIENT') {
      clearIdleTimers();
      idleCountdownRef.current = null;
      setIdleCountdown(null);
      return;
    }
    touch();
    scheduleIdleWarning();
    let lastTouch = Date.now();
    lastActiveRef.current = Date.now();
    const reset = () => {
      if (idleCountdownRef.current !== null) return;
      // Máy ngủ thì setTimeout cũng dừng: khi mở lại, cú di chuột đầu tiên không được tính là "còn thao tác".
      if (Date.now() - lastActiveRef.current > STAFF_IDLE_MS) {
        logout();
        return;
      }
      lastActiveRef.current = Date.now();
      scheduleIdleWarning();
      if (Date.now() - lastTouch > 10_000) {
        lastTouch = Date.now();
        touch(); // ghi mốc thao tác cuối, tối đa 10 giây một lần
      }
    };
    const events = ['mousemove', 'keydown', 'click', 'scroll'];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      clearIdleTimers();
      idleCountdownRef.current = null;
      setIdleCountdown(null);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [accountId, userRole, clearIdleTimers, scheduleIdleWarning, logout]);

  const login = async (email: string, password: string) => {
    const s = await post<Session>('/auth/login', { email, password });
    touch();
    session.set(s);
    return s.user;
  };
  const register = async (body: any) => {
    const s = await post<Session>('/auth/register', body);
    session.set(s);
    return s.user;
  };

  return <Ctx.Provider value={{ user, login, register, logout, idleCountdown, staySignedIn }}>{children}</Ctx.Provider>;
}

export const useAuth = () => useContext(Ctx);

export function homeFor(user: AuthUser): string {
  switch (user.role) {
    case 'PATIENT':
      return '/benh-nhan';
    case 'RECEPTIONIST':
      return '/le-tan/tiep-nhan';
    case 'DOCTOR':
      return user.doctorType === 'LAB' ? '/bac-si/can-lam-sang' : '/bac-si/hang-doi';
    case 'PHARMACIST':
      return '/duoc-si/phat-thuoc';
    case 'ADMIN':
      return '/quan-tri';
  }
}
