import { ReactNode } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { Result } from 'antd';
import { homeFor, useAuth } from './auth';
import type { AuthUser } from './api';
import AppLayout from './components/AppLayout';
import Login from './pages/Login';
import Intro from './pages/Intro';
import Register from './pages/Register';
import PatientHome from './pages/patient/Home';
import Book from './pages/patient/Book';
import MyAppointments from './pages/patient/Appointments';
import Profiles from './pages/patient/Profiles';
import MyHistory from './pages/patient/History';
import PriceList from './pages/patient/PriceList';
import ReceptionQueue from './pages/reception/Queue';
import ReceptionAppointments from './pages/reception/Appointments';
import ReceptionPatients from './pages/reception/Patients';
import Billing from './pages/reception/Billing';
import DoctorQueue from './pages/doctor/Queue';
import Exam from './pages/doctor/Exam';
import LabOrders from './pages/doctor/LabOrders';
import Dispense from './pages/pharmacy/Dispense';
import Stock from './pages/pharmacy/Stock';
import Dashboard from './pages/admin/Dashboard';
import Staff from './pages/admin/Staff';
import Schedules from './pages/admin/Schedules';
import Catalog from './pages/admin/Catalog';
import Invoices from './pages/admin/Invoices';
import Audit from './pages/admin/Audit';
import Emails from './pages/admin/Emails';
import MockGateway from './pages/payment/MockGateway';
import PaymentResult from './pages/payment/PaymentResult';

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
  );
}
