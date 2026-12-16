import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App as AntApp, ConfigProvider } from 'antd';
import viVN from 'antd/locale/vi_VN';
import dayjs from 'dayjs';
import 'dayjs/locale/vi';
import { AuthProvider } from './auth';
import App from './App';
import './styles.css';

dayjs.locale('vi');

createRoot(document.getElementById('root')!).render(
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
);
