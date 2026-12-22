import { Component, ErrorInfo, ReactNode, StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter, RouterProvider } from 'react-router-dom';
import { App as AntApp, Button, ConfigProvider, Result } from 'antd';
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
 * Mỗi lần chạy lại máy chủ (start.bat) thì phải đăng nhập lại: lưu mã lần chạy theo tab (sessionStorage)
 * để đồng bộ với phiên đăng nhập — mọi tab đang mở đều tự xóa phiên cũ khi server restart.
 */
const BOOT_KEY = 'clinic.bootId';
localStorage.removeItem(BOOT_KEY);
async function checkBoot() {
  try {
    const { data } = await axios.get<{ bootId: string }>('/api/auth/boot', { timeout: 3000 });
    if (sessionStorage.getItem(BOOT_KEY) !== data.bootId) {
      session.set(null);
      sessionStorage.setItem(BOOT_KEY, data.bootId);
    }
  } catch {
    /* bỏ qua */
  }
}

class ErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean; message?: string }> {
  state: { hasError: boolean; message?: string } = { hasError: false };
  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message };
  }
  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('UI ErrorBoundary:', error, info);
  }
  render() {
    if (this.state.hasError) {
      return (
        <Result
          status="error"
          title="Giao diện gặp sự cố"
          subTitle={this.state.message || 'Vui lòng tải lại trang.'}
          extra={<Button type="primary" onClick={() => window.location.reload()}>Tải lại trang</Button>}
        />
      );
    }
    return this.props.children;
  }
}

/** Data router thay cho BrowserRouter: màn hình khám cần useBlocker để hỏi trước khi rời trang còn nội dung chưa lưu. */
const router = createBrowserRouter([
  {
    path: '*',
    element: (
      <AuthProvider>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </AuthProvider>
    ),
  },
]);

checkBoot().then(() => createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ConfigProvider
      locale={viVN}
      // Bấm trượt ra ngoài hộp thoại không đóng nó: các form dài (kết quả CLS, hồ sơ bệnh nhân) đang nhập dở sẽ mất hết.
      modal={{ mask: { closable: false } }}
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
        <RouterProvider router={router} />
      </AntApp>
    </ConfigProvider>
  </StrictMode>,
));
