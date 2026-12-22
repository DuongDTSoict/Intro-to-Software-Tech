import { useEffect, useRef, useState } from 'react';
import { io, Socket } from 'socket.io-client';
import { session } from './api';

/**
 * Cập nhật tức thời qua Socket.IO: máy chủ phát "khu vực X vừa đổi", trang đang mở tự tải lại dữ liệu.
 * Dùng một kết nối chung cho cả ứng dụng; kết nối lại khi token đổi (làm mới / đăng nhập lại).
 */
let socket: Socket | null = null;
let socketToken = '';
const ALL_AREAS = '*';
const listeners = new Set<(areas: string[]) => void>();
const statusListeners = new Set<(on: boolean) => void>();

function ensureSocket() {
  const token = session.get()?.accessToken ?? '';
  if (!token) {
    socket?.removeAllListeners();
    socket?.disconnect();
    socket = null;
    socketToken = '';
    return;
  }
  if (socket && socketToken === token) {
    // Sau khi server chủ động ngắt (io server disconnect), Socket.IO không tự kết nối lại.
    if (!socket.connected && !socket.active) socket.connect();
    return;
  }
  socket?.removeAllListeners();
  socket?.disconnect();
  socketToken = token;
  socket = io({ path: '/socket.io', auth: { token }, transports: ['websocket', 'polling'] });
  socket.on('changed', (e: { areas: string[] }) => listeners.forEach((l) => l(e.areas)));
  let dropped = false;
  socket.on('connect', () => {
    statusListeners.forEach((l) => l(true));
    if (dropped) listeners.forEach((l) => l([ALL_AREAS])); // tín hiệu phát lúc mất kết nối không được gửi lại: tải lại mọi khu vực
    dropped = false;
  });
  socket.on('disconnect', () => {
    dropped = true;
    statusListeners.forEach((l) => l(false));
  });
}
window.addEventListener('clinic-session', () => {
  // Luôn ngắt socket khi đăng xuất (dù trang hiện tại không gắn useLive), hoặc nối lại khi có token mới.
  if (!session.get()?.accessToken || socket || listeners.size || statusListeners.size) ensureSocket();
});

export function useLive(areas: string[], onChange: () => void) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const key = areas.join(',');
  useEffect(() => {
    ensureSocket();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const l = (changed: string[]) => {
      if (!changed.some((a) => a === ALL_AREAS || key.split(',').includes(a))) return;
      clearTimeout(timer);
      timer = setTimeout(() => cb.current(), 250); // gom nhiều tín hiệu liền nhau thành một lần tải
    };
    listeners.add(l);
    return () => {
      clearTimeout(timer);
      listeners.delete(l);
    };
  }, [key]);
}

/** Trạng thái kết nối, để hiện chấm "Trực tiếp". */
export function useLiveStatus() {
  const [on, setOn] = useState(!!socket?.connected);
  useEffect(() => {
    ensureSocket();
    setOn(!!socket?.connected);
    statusListeners.add(setOn);
    return () => {
      statusListeners.delete(setOn);
    };
  }, []);
  return on;
}
