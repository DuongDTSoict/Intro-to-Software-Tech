import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App as AntApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import axios from 'axios';
import { AuthProvider } from './auth';
import { session } from './api';
import App from './App';
import './styles.css';

dayjs.locale('vi');

/**
 * Mỗi lần chạy lại máy chủ (start.bat) thì phải đăng nhập lại: máy chủ trả về mã lần chạy,
 * khác mã đã lưu thì xóa phiên cũ trước khi hiện giao diện. Không gọi được máy chủ thì giữ nguyên.
 */
const BOOT_KEY = 'clinic.bootId';
async function checkBoot() {
  try {
    const { data } = await axios.get<{ bootId: string }>('/api/auth/boot', { timeout: 3000 });
    if (localStorage.getItem(BOOT_KEY) !== data.bootId) {
      session.set(null);
      localStorage.setItem(BOOT_KEY, data.bootId);
    }
  } catch {
    /* bỏ qua */
  }
}

checkBoot().then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      locale={viVN}
      theme={{
        // Bộ màu xanh ngọc (teal).
        token: {
          colorPrimary: '#0f766e',
          colorInfo: '#0f766e',
          colorInfoBg: '#f0fdfa',
          colorInfoBorder: '#99f6e4',
          borderRadius: 8,
          fontFamily: "'Inter', 'Segoe UI', system-ui, -apple-system, sans-serif",
          colorBgLayout: '#f4f6f8',
        },
        components: {
          Layout: { siderBg: '#0b3b3a', headerBg: '#ffffff' },
          Menu: { darkItemBg: '#0b3b3a', darkSubMenuItemBg: '#0a3332', darkItemSelectedBg: '#0f766e' },
        },
      }}
    >
      <AntApp>
        <BrowserRouter>
          <AuthProvider>
            <App />
          </AuthProvider>
        </BrowserRouter>
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
));
