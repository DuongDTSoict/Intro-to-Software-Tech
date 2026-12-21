import { useCallback, useEffect, useState } from 'react';
import { App, Badge, Button, DatePicker, Form, Input, InputNumber, Modal, Popconfirm, Select, Space, Table, Tabs, Tag } from 'antd';
import { ImportOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { errorMessage, get, post } from '../../api';
import { fmtDate, fmtDateTime, money } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import MoneyInput from '../../components/MoneyInput';

const TXN: Record<string, [string, string]> = { IMPORT: ['Nhập', 'green'], DISPENSE: ['Phát', 'blue'], DISPOSE: ['Hủy', 'red'], ADJUST: ['Kiểm kê', 'gold'] };

/** DS3 Nhập kho, DS4 Kiểm kê và cảnh báo. readOnly cho bác sĩ và quản trị viên (chỉ xem tồn). */
export default function Stock({ readOnly }: { readOnly?: boolean }) {
  const { message } = App.useApp();
  const [rows, setRows] = useState<any[]>();
  const [txns, setTxns] = useState<any[]>();
  const [filter, setFilter] = useState<'all' | 'alert'>('all');
  const [importing, setImporting] = useState(false);
  const [importSaving, setImportSaving] = useState(false);
  const [adjusting, setAdjusting] = useState<any>(null);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [disposingId, setDisposingId] = useState<number | null>(null);
  const [importForm] = Form.useForm();
  const [adjustForm] = Form.useForm();

  const load = useCallback(() => {
    get('/pharmacy/stock')
      .then(setRows)
      .catch((e) => { message.error(errorMessage(e)); setRows([]); });
    if (!readOnly) {
      get('/pharmacy/txns')
        .then(setTxns)
        .catch((e) => { message.error(errorMessage(e)); setTxns([]); });
    }
  }, [readOnly, message]);
  useEffect(() => {
    load();
  }, [load]);

  const doImport = async () => {
    let v: any;
    try {
      v = await importForm.validateFields();
    } catch {
      return;
    }
    setImportSaving(true);
    try {
      await post('/pharmacy/import', { ...v, expiry: v.expiry.format('YYYY-MM-DD') });
      message.success('Đã nhập kho');
      setImporting(false);
      importForm.resetFields();
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setImportSaving(false);
    }
  };
  const doAdjust = async () => {
    let v: any;
    try {
      v = await adjustForm.validateFields();
    } catch {
      return;
    }
    setAdjustSaving(true);
    try {
      await post(`/pharmacy/batches/${adjusting.id}/adjust`, v);
      message.success('Đã điều chỉnh tồn');
      setAdjusting(null);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setAdjustSaving(false);
    }
  };
  const dispose = async (b: any) => {
    if (disposingId !== null) return;
    setDisposingId(b.id);
    try {
      await post(`/pharmacy/batches/${b.id}/dispose`, { reason: 'Hủy lô hết hạn' });
      message.success(`Đã hủy lô ${b.lotNo}`);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setDisposingId(null);
    }
  };

  const alerts = rows?.filter((m) => m.lowStock || m.expiringLots || m.expiredLots) ?? [];
  const today = dayjs().format('YYYY-MM-DD');
  const soon = dayjs().add(60, 'day').format('YYYY-MM-DD');

  const stockTable = (
    <>
      <Space style={{ marginBottom: 12 }}>
        <Select value={filter} onChange={setFilter} options={[{ value: 'all', label: 'Tất cả thuốc' }, { value: 'alert', label: `Cần chú ý (${alerts.length})` }]} style={{ width: 200 }} />
      </Space>
      <Table
        rowKey="id"
        size="small"
        loading={!rows}
        dataSource={filter === 'alert' ? alerts : rows}
        scroll={{ x: 800 }}
        pagination={{ pageSize: 20 }}
        expandable={{
          rowExpandable: (m) => m.lots.length > 0,
          expandedRowRender: (m) => (
            <Table
              rowKey="id"
              size="small"
              pagination={false}
              dataSource={m.lots}
              columns={[
                { title: 'Số lô', dataIndex: 'lotNo' },
                {
                  title: 'Hạn dùng',
                  render: (_: any, b: any) => {
                    const d = b.expiry.slice(0, 10);
                    return <>{fmtDate(d)} {d < today ? <Tag color="red">Hết hạn</Tag> : d <= soon ? <Tag color="orange">Sắp hết hạn</Tag> : null}</>;
                  },
                },
                { title: 'Còn', dataIndex: 'quantity' },
                { title: 'Giá nhập', dataIndex: 'importPrice', render: money },
                { title: 'Nhà cung cấp', dataIndex: 'supplier' },
                ...(!readOnly
                  ? [
                      {
                        title: '',
                        render: (_: any, b: any) => (
                          <Space size={4}>
                            <Button size="small" onClick={() => { setAdjusting({ ...b, medicine: m }); adjustForm.setFieldsValue({ quantity: b.quantity, reason: '' }); }}>Kiểm kê</Button>
                            {b.expiry.slice(0, 10) < today && (
                              <Popconfirm title={`Hủy toàn bộ ${b.quantity} ${m.unit} của lô ${b.lotNo}?`} onConfirm={() => dispose(b)}>
                                <Button size="small" danger loading={disposingId === b.id} disabled={disposingId !== null}>Hủy lô</Button>
                              </Popconfirm>
                            )}
                          </Space>
                        ),
                      },
                    ]
                  : []),
              ]}
            />
          ),
        }}
        columns={[
          { title: 'Thuốc', render: (_, m) => <><b>{m.name} {m.strength}</b><div className="muted">{m.activeIngredient}</div></> },
          { title: 'Đơn vị', dataIndex: 'unit', width: 70 },
          { title: 'Tồn (còn hạn)', dataIndex: 'onHand', align: 'right' },
          { title: 'Đã giữ chỗ', dataIndex: 'reserved', align: 'right' },
          { title: 'Có thể bán', dataIndex: 'available', align: 'right', render: (v, m) => <b style={{ color: m.lowStock ? '#cf1322' : undefined }}>{v}</b> },
          { title: 'Tối thiểu', dataIndex: 'minStock', align: 'right' },
          {
            title: 'Cảnh báo',
            render: (_, m) => (
              <Space size={4} wrap>
                {m.lowStock && <Tag color="red">Sắp hết hàng</Tag>}
                {m.expiringLots > 0 && <Tag color="orange">{m.expiringLots} lô sắp hết hạn</Tag>}
                {m.expiredLots > 0 && <Tag color="volcano">{m.expiredLots} lô hết hạn</Tag>}
                {!m.active && <Tag>Ngừng dùng</Tag>}
              </Space>
            ),
          },
        ]}
      />
    </>
  );

  return (
    <>
      <PageHeader title={readOnly ? 'Tồn kho thuốc' : 'Kho thuốc'} extra={!readOnly && <Button type="primary" icon={<ImportOutlined />} onClick={() => setImporting(true)}>Nhập kho</Button>} />
      {readOnly ? (
        stockTable
      ) : (
        <Tabs
          items={[
            { key: 'stock', label: <>Tồn kho <Badge count={alerts.length} /></>, children: stockTable },
            {
              key: 'txns',
              label: 'Phiếu kho',
              children: (
                <Table
                  rowKey="id"
                  size="small"
                  loading={!txns}
                  dataSource={txns}
                  scroll={{ x: 700 }}
                  columns={[
                    { title: 'Thời điểm', render: (_, t) => fmtDateTime(t.createdAt) },
                    { title: 'Loại', render: (_, t) => <Tag color={TXN[t.type][1]}>{TXN[t.type][0]}</Tag> },
                    { title: 'Thuốc', render: (_, t) => t.batch.medicine.name },
                    { title: 'Lô', render: (_, t) => t.batch.lotNo },
                    { title: 'Số lượng', dataIndex: 'quantity', render: (q) => (q > 0 ? `+${q}` : q) },
                    { title: 'Người thực hiện', render: (_, t) => t.staff.fullName },
                    { title: 'Lý do', dataIndex: 'reason' },
                  ]}
                />
              ),
            },
          ]}
        />
      )}
      <Modal open={importing} title="Nhập kho theo lô" okText="Nhập kho" onOk={doImport} confirmLoading={importSaving} onCancel={() => { setImporting(false); importForm.resetFields(); }} destroyOnHidden>
        <Form form={importForm} layout="vertical">
          <Form.Item name="medicineId" label="Thuốc" rules={[{ required: true, message: 'Chọn thuốc' }]}>
            <Select showSearch optionFilterProp="label" options={rows?.filter((m) => m.active).map((m) => ({ value: m.id, label: `${m.name} ${m.strength ?? ''} (${m.unit})` }))} />
          </Form.Item>
          <Space.Compact block>
            <Form.Item name="lotNo" label="Số lô" rules={[{ required: true }]} style={{ flex: 1 }}><Input /></Form.Item>
            <Form.Item name="expiry" label="Hạn dùng" rules={[{ required: true }]} style={{ flex: 1 }}>
              <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} disabledDate={(d) => d.isBefore(dayjs().add(1, 'day'), 'day')} />
            </Form.Item>
          </Space.Compact>
          <Space.Compact block>
            <Form.Item name="quantity" label="Số lượng" rules={[{ required: true }]} style={{ flex: 1 }}><InputNumber min={1} precision={0} style={{ width: '100%' }} /></Form.Item>
            <Form.Item name="importPrice" label="Giá nhập (đ)" rules={[{ required: true }]} style={{ flex: 1 }}><MoneyInput step={100} /></Form.Item>
          </Space.Compact>
          <Form.Item name="supplier" label="Nhà cung cấp"><Input /></Form.Item>
        </Form>
      </Modal>
      <Modal open={!!adjusting} title={`Kiểm kê lô ${adjusting?.lotNo} · ${adjusting?.medicine?.name}`} okText="Lưu" onOk={doAdjust} confirmLoading={adjustSaving} onCancel={() => setAdjusting(null)}>
        <Form form={adjustForm} layout="vertical">
          <Form.Item name="quantity" label="Số lượng thực tế" rules={[{ required: true }]}><InputNumber min={0} precision={0} style={{ width: '100%' }} /></Form.Item>
          <Form.Item name="reason" label="Lý do điều chỉnh" rules={[{ required: true, message: 'Nhập lý do' }]}><Input /></Form.Item>
        </Form>
      </Modal>
    </>
  );
}
