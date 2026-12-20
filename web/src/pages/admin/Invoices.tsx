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
  const [printing, setPrinting] = useState<any>(null);
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    setRows(undefined);
    get('/admin/invoices', { status }).then((data) => {
      if (req === reqRef.current) setRows(data);
    });
  }, [status]);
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

  return (
    <>
      <PageHeader title="Hóa đơn, hoàn tiền" extra={<Segmented value={status} onChange={(v) => setStatus(v as string)} options={[{ value: 'PAID', label: 'Đã thu' }, { value: 'REFUNDED', label: 'Đã hoàn tiền' }]} />} />
      <Table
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
          { title: 'Hình thức', render: (_, i) => i.txns.map((t: any) => (t.type === 'REFUND' ? 'Hoàn' : t.method === 'CASH' ? 'Tiền mặt' : 'VNPAY')).join(', ') },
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
