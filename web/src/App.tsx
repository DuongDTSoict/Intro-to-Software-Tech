import { lazy, ReactNode, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Result, Spin } from 'antd';
import { homeFor, useAuth } from './auth';
import type { AuthUser } from './api';
import AppLayout from './components/AppLayout';

const Login = lazy(() => import('./pages/Login'));
const Intro = lazy(() => import('./pages/Intro'));
const Register = lazy(() => import('./pages/Register'));
const PatientHome = lazy(() => import('./pages/patient/Home'));
const Book = lazy(() => import('./pages/patient/Book'));
const MyAppointments = lazy(() => import('./pages/patient/Appointments'));
const Profiles = lazy(() => import('./pages/patient/Profiles'));
const MyHistory = lazy(() => import('./pages/patient/History'));
const PriceList = lazy(() => import('./pages/patient/PriceList'));
const ReceptionQueue = lazy(() => import('./pages/reception/Queue'));
const ReceptionAppointments = lazy(() => import('./pages/reception/Appointments'));
const ReceptionPatients = lazy(() => import('./pages/reception/Patients'));
const Billing = lazy(() => import('./pages/reception/Billing'));
const DoctorQueue = lazy(() => import('./pages/doctor/Queue'));
const Exam = lazy(() => import('./pages/doctor/Exam'));
const LabOrders = lazy(() => import('./pages/doctor/LabOrders'));
const Dispense = lazy(() => import('./pages/pharmacy/Dispense'));
const Stock = lazy(() => import('./pages/pharmacy/Stock'));
const Dashboard = lazy(() => import('./pages/admin/Dashboard'));
const Staff = lazy(() => import('./pages/admin/Staff'));
const Schedules = lazy(() => import('./pages/admin/Schedules'));
const Catalog = lazy(() => import('./pages/admin/Catalog'));
const Invoices = lazy(() => import('./pages/admin/Invoices'));
const Audit = lazy(() => import('./pages/admin/Audit'));
const Emails = lazy(() => import('./pages/admin/Emails'));
const MockGateway = lazy(() => import('./pages/payment/MockGateway'));
const PaymentResult = lazy(() => import('./pages/payment/PaymentResult'));

function PageFallback() {
  return (
    <div style={{ minHeight: '40vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
      <Spin size="large" />
    </div>
  );
}

function Guard({ roles, doctorType, children }: { roles: AuthUser['role'][]; doctorType?: 'EXAM' | 'LAB'; children: ReactNode }) {
  const { user } = useAuth();
  if (!user) return <Navigate to="/dang-nhap" replace />;
  if (!roles.includes(user.role)) return <Result status="403" title="Không có quyền" subTitle="Trang này không dành cho vai trò của bạn." />;
  if (doctorType && user.role === 'DOCTOR' && user.doctorType !== doctorType) {
    return <Result status="403" title="Không có quyền" subTitle={doctorType === 'LAB' ? 'Trang này dành cho bác sĩ cận lâm sàng.' : 'Trang này dành cho bác sĩ khám bệnh.'} />;
  }
  return <>{children}</>;
}

export default function App() {
  const { user } = useAuth();
  return (
    <Suspense fallback={<PageFallback />}>
      <Routes>
        <Route path="/" element={<Intro />} />
        <Route path="/gioi-thieu" element={<Intro />} />
        <Route path="/vnpay-mock" element={<MockGateway />} />
        <Route path="/thanh-toan/ket-qua" element={<PaymentResult />} />
        <Route path="/dang-nhap" element={user ? <Navigate to={homeFor(user)} replace /> : <Login />} />
        <Route path="/dang-ky" element={user ? <Navigate to={homeFor(user)} replace /> : <Register />} />
        <Route element={user ? <AppLayout /> : <Navigate to="/dang-nhap" replace />}>
          <Route path="/benh-nhan" element={<Guard roles={['PATIENT']}><PatientHome /></Guard>} />
          <Route path="/benh-nhan/dat-lich" element={<Guard roles={['PATIENT']}><Book /></Guard>} />
          <Route path="/benh-nhan/lich-hen" element={<Guard roles={['PATIENT']}><MyAppointments /></Guard>} />
          <Route path="/benh-nhan/lich-su" element={<Guard roles={['PATIENT']}><MyHistory /></Guard>} />
          <Route path="/benh-nhan/ho-so" element={<Guard roles={['PATIENT']}><Profiles /></Guard>} />
          <Route path="/benh-nhan/bang-gia" element={<Guard roles={['PATIENT']}><PriceList /></Guard>} />

          <Route path="/le-tan/tiep-nhan" element={<Guard roles={['RECEPTIONIST', 'ADMIN']}><ReceptionQueue /></Guard>} />
          <Route path="/le-tan/lich-hen" element={<Guard roles={['RECEPTIONIST', 'ADMIN']}><ReceptionAppointments /></Guard>} />
          <Route path="/le-tan/benh-nhan" element={<Guard roles={['RECEPTIONIST', 'ADMIN']}><ReceptionPatients /></Guard>} />
          <Route path="/le-tan/thu-tien" element={<Guard roles={['RECEPTIONIST', 'ADMIN']}><Billing /></Guard>} />

          <Route path="/bac-si/hang-doi" element={<Guard roles={['DOCTOR']} doctorType="EXAM"><DoctorQueue /></Guard>} />
          <Route path="/bac-si/kham/:id" element={<Guard roles={['DOCTOR']} doctorType="EXAM"><Exam /></Guard>} />
          <Route path="/bac-si/can-lam-sang" element={<Guard roles={['DOCTOR']} doctorType="LAB"><LabOrders /></Guard>} />
          <Route path="/bac-si/ton-kho" element={<Guard roles={['DOCTOR']} doctorType="EXAM"><Stock readOnly /></Guard>} />

          <Route path="/duoc-si/phat-thuoc" element={<Guard roles={['PHARMACIST']}><Dispense /></Guard>} />
          <Route path="/duoc-si/kho" element={<Guard roles={['PHARMACIST']}><Stock /></Guard>} />

          <Route path="/quan-tri" element={<Guard roles={['ADMIN']}><Dashboard /></Guard>} />
          <Route path="/quan-tri/nhan-su" element={<Guard roles={['ADMIN']}><Staff /></Guard>} />
          <Route path="/quan-tri/lich-lam-viec" element={<Guard roles={['ADMIN']}><Schedules /></Guard>} />
          <Route path="/quan-tri/danh-muc" element={<Guard roles={['ADMIN']}><Catalog /></Guard>} />
          <Route path="/quan-tri/hoa-don" element={<Guard roles={['ADMIN']}><Invoices /></Guard>} />
          <Route path="/quan-tri/kho" element={<Guard roles={['ADMIN']}><Stock readOnly /></Guard>} />
          <Route path="/quan-tri/nhat-ky" element={<Guard roles={['ADMIN']}><Audit /></Guard>} />
          <Route path="/quan-tri/email" element={<Guard roles={['ADMIN']}><Emails /></Guard>} />
        </Route>
        <Route path="*" element={<Navigate to={user ? homeFor(user) : '/gioi-thieu'} replace />} />
      </Routes>
    </Suspense>
  );
}
