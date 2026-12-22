import { createPortal } from 'react-dom';
import { Button, Modal } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { ageText, fmtDate, fmtDateTime, genderText, money, rxUsageText, viNum } from '../format';
import { INVOICE_TYPE } from '../labels';
import { CLINIC_ADDRESS, CLINIC_NAME, CLINIC_PHONE } from '../clinic';

const CLINIC = { name: CLINIC_NAME.toUpperCase(), address: CLINIC_ADDRESS, phone: CLINIC_PHONE };

function Header() {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
      <div>
        <b>{CLINIC.name}</b>
        <div>{CLINIC.address}</div>
        <div>ĐT: {CLINIC.phone}</div>
      </div>
    </div>
  );
}

/** Đơn thuốc theo mẫu Thông tư 26/2025/TT-BYT (rút gọn): số định danh, nơi cư trú; trẻ dưới 72 tháng ghi tháng tuổi, cân nặng. */
export function PrescriptionDoc({ visit, patient }: { visit: any; patient: any }) {
  const rx = visit.prescription;
  const months = patient.dob ? Math.floor((Date.now() - new Date(patient.dob).getTime()) / (30.44 * 86400_000)) : null;
  return (
    <div className="print-doc">
      <Header />
      <h3>Đơn thuốc</h3>
      <div>Mã đơn: DT{String(rx.id).padStart(6, '0')} · Mã hồ sơ: {patient.code}</div>
      <div>
        Họ tên: <b>{patient.fullName}</b>
        {[ageText(patient.dob), genderText(patient.gender), months !== null && months < 72 && visit.record?.weight ? `Cân nặng: ${viNum(visit.record.weight)} kg` : ''].filter(Boolean).map((x) => ` · ${x}`).join('')}
      </div>
      <div>Số định danh: {patient.nationalId || '—'} · Nơi cư trú: {patient.address || '—'}</div>
      <div>
        Chẩn đoán: {visit.record?.diagnosis} {visit.record?.icd10 ? `(${visit.record.icd10})` : ''}
      </div>
      <table>
        <thead>
          <tr>
            <th>#</th>
            <th>Tên thuốc, hàm lượng</th>
            <th>Số lượng</th>
            <th>Cách dùng</th>
          </tr>
        </thead>
        <tbody>
          {rx.items.map((it: any, i: number) => (
            <tr key={it.id}>
              <td>{i + 1}</td>
              <td>
                {it.medicine.name} {it.medicine.strength}
                <div style={{ fontSize: 12 }}>({it.medicine.activeIngredient})</div>
              </td>
              <td>
                {it.quantity} {it.medicine.unit}
                {it.outsideQuantity > 0 && <div style={{ fontSize: 12 }}>mua ngoài {it.outsideQuantity}</div>}
              </td>
              <td>
                {rxUsageText(it)}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {visit.record?.advice && <div>Lời dặn: {visit.record.advice}</div>}
      {rx.note && <div>Ghi chú: {rx.note}</div>}
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 24, textAlign: 'center' }}>
        <div>
          Ngày {fmtDate(rx.createdAt)}
          <br />
          Bác sĩ khám bệnh
          <br />
          <br />
          <br />
          <b>{visit.doctor?.fullName}</b>
        </div>
      </div>
    </div>
  );
}

export function InvoiceDoc({ invoice }: { invoice: any }) {
  const p = invoice.visit.patient;
  return (
    <div className="print-doc">
      <Header />
      <h3>Hóa đơn {INVOICE_TYPE[invoice.type]?.toLowerCase()}</h3>
      <div>
        Số: HD{String(invoice.id).padStart(6, '0')} · {fmtDateTime(invoice.paidAt ?? invoice.createdAt)}
      </div>
      <div>
        Bệnh nhân: <b>{p.fullName}</b> ({p.code}) · Bác sĩ: {invoice.visit.doctor?.fullName}
      </div>
      <table>
        <thead>
          <tr>
            <th>Khoản</th>
            <th>SL</th>
            <th>Đơn giá</th>
            <th>Thành tiền</th>
          </tr>
        </thead>
        <tbody>
          {invoice.items.map((i: any) => (
            <tr key={i.id}>
              <td>{i.name}</td>
              <td>{i.quantity}</td>
              <td>{money(i.unitPrice)}</td>
              <td>{money(i.quantity * i.unitPrice)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <div style={{ textAlign: 'right' }}>
        Tổng: {money(invoice.total)}
        {invoice.discount > 0 && <> · Giảm: {money(invoice.discount)}</>}
        <br />
        <b>Phải trả: {money(invoice.total - invoice.discount)}</b>
      </div>
    </div>
  );
}

/** Hộp xem trước bản in; nút In dùng hộp thoại in của trình duyệt (có thể chọn "Lưu dưới dạng PDF"). */
export function PrintModal({ open, onClose, title, children }: { open: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  return (
    <>
      <Modal
        open={open}
        onCancel={onClose}
        title={title}
        width={760}
        footer={[
          <Button key="close" onClick={onClose}>
            Đóng
          </Button>,
          <Button key="print" type="primary" icon={<PrinterOutlined />} onClick={() => window.print()}>
            In / Lưu PDF
          </Button>,
        ]}
      >
        <div className="print-area">{children}</div>
      </Modal>
      {open && createPortal(<div className="print-portal">{children}</div>, document.body)}
    </>
  );
}
