import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Input, Modal, Segmented, Table, Tag } from 'antd';
import { PrinterOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { fmtDateTime, money } from '../../format';
import { INVOICE_STATUS, INVOICE_TYPE, StatusTag } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import { InvoiceDoc, PrintModal } from '../../components/Prints';

/** Hóa đơn đã thu không được sửa; muốn điều chỉnh phải hoàn tiền, có quản trị viên duyệt. */
export default function Invoices() {
  const { message } = App.useApp();
  const [status, setStatus] = useState('PAID');
  const [rows, setRows] = useState<any[]>();
  const [refunding, setRefunding] = useState<any>(null);
  const [reason, setReason] = useState('');
  const [saving, setSaving] = useState(false);
  const [resolving, setResolving] = useState<any>(null);
  const [printing, setPrinting] = useState<any>(null);
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    setRows(undefined);
    (status === 'NEEDS_REFUND' ? get('/admin/payments/needs-refund') : get('/admin/invoices', { status }))
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
  }, [status, message]);
  useEffect(() => {
    load();
  }, [load]);

  const refund = async () => {
    setSaving(true);
    try {
      await post(`/admin/invoices/${refunding.id}/refund`, { reason });
      message.success('Đã duyệt hoàn tiền');
      setRefunding(null);
      setReason('');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const resolve = async () => {
    setSaving(true);
    try {
      await post(`/admin/payments/${resolving.id}/resolve-refund`, { reason });
      message.success('Đã ghi nhận hoàn tiền cho khách');
      setResolving(null);
      setReason('');
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <PageHeader title="Hóa đơn, hoàn tiền" extra={<Segmented value={status} onChange={(v) => { setRows(undefined); setStatus(v as string); }} options={[{ value: 'PAID', label: 'Đã thu' }, { value: 'REFUNDED', label: 'Đã hoàn tiền' }, { value: 'NEEDS_REFUND', label: 'Cần hoàn VNPAY' }]} />} />
      {status === 'NEEDS_REFUND' ? (
        <Table
          key="txns"
          rowKey="id"
          size="small"
          loading={!rows}
          dataSource={rows}
          scroll={{ x: 900 }}
          locale={{ emptyText: 'Không có giao dịch VNPAY nào cần hoàn' }}
          columns={[
            { title: 'Mã giao dịch', dataIndex: 'txnRef' },
            { title: 'Mã VNPAY', dataIndex: 'gatewayTxnNo', render: (x) => x ?? '—' },
            { title: 'Số HĐ', render: (_, t) => `HD${String(t.invoiceId).padStart(6, '0')}` },
            { title: 'Bệnh nhân', render: (_, t) => <>{t.invoice?.visit.patient.fullName}<div className="muted">{t.invoice?.visit.patient.code} · {t.invoice?.visit.patient.phone ?? '—'}</div></> },
            { title: 'Tạo lúc', render: (_, t) => fmtDateTime(t.createdAt) },
            { title: 'Số tiền', align: 'right', render: (_, t) => money(t.amount) },
            { title: '', render: (_, t) => <Button size="small" danger type="link" onClick={() => { setReason(''); setResolving(t); }}>Đã hoàn tiền</Button> },
          ]}
        />
      ) : (
      <Table
        key="invoices"
        rowKey="id"
        size="small"
        loading={!rows}
        dataSource={rows}
        scroll={{ x: 900 }}
        columns={[
          { title: 'Số HĐ', render: (_, i) => `HD${String(i.id).padStart(6, '0')}` },
          { title: 'Bệnh nhân', render: (_, i) => <>{i.visit.patient.fullName}<div className="muted">{i.visit.patient.code}</div></> },
          { title: 'Loại', render: (_, i) => <Tag>{INVOICE_TYPE[i.type]}</Tag> },
          { title: 'Thu lúc', render: (_, i) => fmtDateTime(i.paidAt) },
          {
            title: 'Hình thức',
            render: (_, i) => {
              const valid = i.txns.filter((t: any) => t.status === 'SUCCESS' || t.status === 'SUCCESS_NEEDS_REFUND');
              if (!valid.length) return '—';
              return valid.map((t: any, idx: number) =>
                t.status === 'SUCCESS_NEEDS_REFUND' ? (
                  <Tag key={idx} color="red">Cần đối soát hoàn VNPAY</Tag>
                ) : (
                  <span key={idx}>{idx > 0 ? ', ' : ''}{t.type === 'REFUND' ? 'Hoàn' : t.method === 'CASH' ? 'Tiền mặt' : 'VNPAY'}</span>
                ),
              );
            },
          },
          { title: 'Số tiền', align: 'right', render: (_, i) => money(i.total - i.discount) },
          { title: 'Trạng thái', render: (_, i) => <StatusTag map={INVOICE_STATUS} value={i.status} /> },
          {
            title: '',
            render: (_, i) => (
              <>
                <Button size="small" type="link" icon={<PrinterOutlined />} onClick={() => setPrinting(i)} />
                {i.status === 'PAID' && <Button size="small" danger type="link" onClick={() => { setReason(''); setRefunding(i); }}>Hoàn tiền</Button>}
              </>
            ),
          },
        ]}
      />
      )}
      <Modal open={!!resolving} title={`Xác nhận đã hoàn giao dịch ${resolving?.txnRef ?? ''}`} okText="Đã hoàn tiền" okButtonProps={{ danger: true, disabled: !reason.trim() }} confirmLoading={saving} onOk={resolve} onCancel={() => { setResolving(null); setReason(''); }}>
        <p>Chỉ xác nhận sau khi đã hoàn {money(resolving?.amount ?? 0)} cho khách trên trang merchant VNPAY hoặc bằng tiền mặt. Hệ thống không tự chuyển tiền.</p>
        <Input.TextArea rows={3} placeholder="Mã tham chiếu hoàn tiền / ghi chú (bắt buộc)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
      <Modal open={!!refunding} title={`Duyệt hoàn tiền HD${String(refunding?.id ?? '').padStart(6, '0')}`} okText="Duyệt hoàn tiền" okButtonProps={{ danger: true, disabled: !reason.trim() }} confirmLoading={saving} onOk={refund} onCancel={() => { setRefunding(null); setReason(''); }}>
        <p>
          Hoàn {money((refunding?.total ?? 0) - (refunding?.discount ?? 0))} cho {refunding?.visit.patient.fullName}. Chỉ định cận lâm sàng chưa làm sẽ bị hủy; thuốc chưa phát được trả lại kho.
        </p>
        <Input.TextArea rows={3} placeholder="Lý do hoàn tiền (bắt buộc)" value={reason} onChange={(e) => setReason(e.target.value)} />
      </Modal>
      <PrintModal open={!!printing} onClose={() => setPrinting(null)} title="Hóa đơn">
        {printing && <InvoiceDoc invoice={printing} />}
      </PrintModal>
    </>
  );
}
