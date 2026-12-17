import { createContext, ReactNode, useContext, useEffect, useState } from 'react';
import { AuthUser, post, session, Session } from './api';

interface AuthCtx {
  user: AuthUser | null;
  login: (email: string, password: string) => Promise<AuthUser>;
  register: (body: any) => Promise<AuthUser>;
  logout: () => void;
}

const Ctx = createContext<AuthCtx>(null!);
const STAFF_IDLE_MS = 30 * 60 * 1000;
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

  useEffect(() => {
    const sync = () => setUser(session.get()?.user ?? null);
    window.addEventListener('clinic-session', sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener('clinic-session', sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  // Nhân viên tự đăng xuất sau 30 phút không thao tác.
  useEffect(() => {
    if (!user || user.role === 'PATIENT') return;
    touch();
    let timer = window.setTimeout(logout, STAFF_IDLE_MS);
    let lastTouch = Date.now();
    const reset = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(logout, STAFF_IDLE_MS);
      if (Date.now() - lastTouch > 10_000) {
        lastTouch = Date.now();
        touch(); // ghi mốc thao tác cuối, tối đa 10 giây một lần
      }
    };
    const events = ['mousemove', 'keydown', 'click', 'scroll'];
    events.forEach((e) => window.addEventListener(e, reset, { passive: true }));
    return () => {
      window.clearTimeout(timer);
      events.forEach((e) => window.removeEventListener(e, reset));
    };
  }, [user]);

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
  const logout = () => {
    sessionStorage.removeItem(LAST_ACTIVE);
    session.set(null);
  };

  return <Ctx.Provider value={{ user, login, register, logout }}>{children}</Ctx.Provider>;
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
