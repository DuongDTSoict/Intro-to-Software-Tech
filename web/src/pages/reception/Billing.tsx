import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Alert, Modal, Result, Spin, Statistic, Button, Card, Checkbox, Col, Descriptions, Empty, List, Popconfirm, Row, Space, Table, Tabs, Tag, Typography } from 'antd';
import { DollarOutlined, ExportOutlined, PrinterOutlined, QrcodeOutlined, ReloadOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { fmtDateTime, money, today, useInterval } from '../../format';
import { INVOICE_TYPE } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import MoneyInput from '../../components/MoneyInput';
import { InvoiceDoc, PrintModal } from '../../components/Prints';
import { useLive } from '../../live';

type BusyAction = '' | 'discount' | 'purchase' | 'pay' | 'vnpay' | 'cancel';

/** LT5 Lập hóa đơn (tự lấy từ chỉ định và đơn thuốc), LT6 Thu tiền. */
export default function Billing() {
  const { message } = App.useApp();
  const [pending, setPending] = useState<any[]>();
  const [paid, setPaid] = useState<any[]>();
  const [selectedId, setSelectedId] = useState<number>();
  const [printing, setPrinting] = useState<any>(null);
  const [vnpay, setVnpay] = useState<any>(null);
  const [discountDraft, setDiscountDraft] = useState<number>(0);
  const [busy, setBusy] = useState<BusyAction>('');
  const opQueueRef = useRef<Promise<any>>(Promise.resolve());

  const load = useCallback(() => {
    get('/reception/invoices', { status: 'PENDING' })
      .then(setPending)
      .catch((e) => { message.error(errorMessage(e)); setPending([]); });
    get('/reception/invoices', { status: 'PAID', date: today() })
      .then(setPaid)
      .catch((e) => { message.error(errorMessage(e)); setPaid([]); });
  }, [message]);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['billing'], load);
  useInterval(load, 60000);

  const selected = pending?.find((i) => i.id === selectedId) ?? pending?.[0];
  useEffect(() => {
    setDiscountDraft(selected?.discount ?? 0);
  }, [selected?.id, selected?.discount]);

  const replace = (inv: any) => {
    setPending((list) => list?.map((x) => (x.visitId === inv.visitId && x.type === inv.type ? inv : x)));
    setSelectedId((cur) => cur ?? inv.id); // lễ tân đã bấm sang hóa đơn khác trong lúc lưu thì không kéo về
  };

  // Rời ô giảm giá để bấm nút khác: đang lưu giảm giá mà khóa nút ngay thì cú bấm đó bị mất. Các thao tác đã xếp hàng nên không cần khóa.
  const locked = !!busy && busy !== 'discount';

  // Xếp hàng tuần tự các thao tác lên hóa đơn (chống đua onBlur discount vs togglePurchase / pay / VNPAY).
  const enqueue = <T,>(fn: () => Promise<T>): Promise<T> => {
    const next = opQueueRef.current.then(fn, fn);
    opQueueRef.current = next.catch(() => undefined);
    return next;
  };

  const commitDiscountInner = async (inv: any, rawValue: number) => {
    const v = Math.max(0, Math.min(inv.total, Math.round(Number(rawValue) || 0)));
    setDiscountDraft(v);
    if (v === inv.discount) return inv;
    const updated = await post(`/reception/invoices/${inv.id}/discount`, { discount: v });
    replace(updated);
    return updated;
  };

  const handleDiscountBlur = () => {
    if (!selected || busy) return;
    const snap = selected;
    const draft = discountDraft;
    if (Math.max(0, Math.min(snap.total, Math.round(Number(draft) || 0))) === snap.discount) return;
    enqueue(async () => {
      setBusy('discount');
      try {
        await commitDiscountInner(snap, draft);
      } catch (e) {
        message.error(errorMessage(e));
      } finally {
        setBusy('');
      }
    });
  };

  const pay = () => {
    if (!selected || locked) return;
    const snap = selected;
    const draft = discountDraft;
    const shownAmount = snap.total - Math.max(0, Math.min(snap.total, Math.round(Number(draft) || 0)));
    enqueue(async () => {
      setBusy('pay');
      try {
        const current = await commitDiscountInner(snap, draft);
        // Gửi kèm số tiền đang hiện trên màn hình: hóa đơn bị sửa ở máy khác thì máy chủ từ chối thu.
        const inv = await post(`/reception/invoices/${current.id}/pay-cash`, { expectedAmount: shownAmount });
        message.success('Đã thu tiền');
        setPrinting(inv);
        load();
      } catch (e) {
        message.error(errorMessage(e));
        load();
      } finally {
        setBusy('');
      }
    });
  };

  const openVnpay = () => {
    if (!selected || locked) return;
    const snap = selected;
    const draft = discountDraft;
    enqueue(async () => {
      setBusy('vnpay');
      try {
        const current = await commitDiscountInner(snap, draft);
        setVnpay(current);
      } catch (e) {
        message.error(errorMessage(e));
      } finally {
        setBusy('');
      }
    });
  };

  const togglePurchase = (itemIds: number[]) => {
    if (!selected || locked) return;
    const snap = selected;
    enqueue(async () => {
      setBusy('purchase');
      try {
        replace(await post(`/reception/invoices/${snap.id}/purchase`, { itemIds }));
      } catch (e) {
        message.error(errorMessage(e));
      } finally {
        setBusy('');
      }
    });
  };

  const cancelLab = () => {
    if (!selected || locked) return;
    const id = selected.id;
    enqueue(async () => {
      setBusy('cancel');
      try {
        await post(`/reception/invoices/${id}/cancel-lab`);
        message.success('Đã hủy chỉ định. Bệnh nhân quay lại hàng chờ của bác sĩ.');
        setSelectedId(undefined);
        load();
      } catch (e) {
        message.error(errorMessage(e));
      } finally {
        setBusy('');
      }
    });
  };

  const rx = selected?.visit.prescription;
  const rxItems = rx?.items ?? [];
  const totalPaidToday = (paid ?? []).reduce((s, i: any) => s + i.total - i.discount, 0);

  return (
    <>
      <PageHeader title="Thu tiền" extra={<Button icon={<ReloadOutlined />} onClick={load} />} />
      <Tabs
        items={[
          {
            key: 'pending',
            label: `Chờ thu (${pending?.length ?? 0})`,
            children: (
              <Row gutter={[16, 16]}>
                <Col xs={24} lg={9}>
                  <Card size="small" title="Hóa đơn chờ thu">
                    <List
                      loading={!pending}
                      dataSource={pending ?? []}
                      locale={{ emptyText: <Empty description="Không có hóa đơn chờ thu" /> }}
                      renderItem={(inv: any) => (
                        <List.Item onClick={() => !locked && setSelectedId(inv.id)} style={{ cursor: locked ? 'wait' : 'pointer', background: selected?.id === inv.id ? '#f0fdfa' : undefined, paddingInline: 8, borderRadius: 6 }}>
                          <List.Item.Meta
                            title={<>{inv.visit.patient.fullName} <Tag color={inv.type === 'LAB' ? 'purple' : 'gold'}>{INVOICE_TYPE[inv.type]}</Tag></>}
                            description={`${inv.visit.patient.code} · Phòng ${inv.visit.room.code} · số ${inv.visit.queueNo}`}
                          />
                          <b>{money(inv.total - inv.discount)}</b>
                        </List.Item>
                      )}
                    />
                  </Card>
                </Col>
                <Col xs={24} lg={15}>
                  {!selected ? (
                    <Card><Empty description="Chọn một hóa đơn" /></Card>
                  ) : (
                    <Card
                      size="small"
                      title={<>Hóa đơn {INVOICE_TYPE[selected.type].toLowerCase()} · HD{String(selected.id).padStart(6, '0')}</>}
                      extra={<Typography.Text type="secondary">Lập lúc {fmtDateTime(selected.createdAt)}</Typography.Text>}
                    >
                      <Descriptions size="small" column={{ xs: 1, md: 2 }}>
                        <Descriptions.Item label="Bệnh nhân">{selected.visit.patient.fullName} ({selected.visit.patient.code})</Descriptions.Item>
                        <Descriptions.Item label="Bác sĩ">{selected.visit.doctor.fullName}</Descriptions.Item>
                      </Descriptions>
                      {selected.type === 'LAB' && <Alert type="info" showIcon style={{ margin: '8px 0' }} title="Tiền cận lâm sàng thu trước khi làm. Sau khi thu, phiếu chuyển đến phòng thực hiện." />}
                      {selected.type === 'FINAL' && rxItems.length > 0 && (
                        <Card size="small" type="inner" title="Thuốc bệnh nhân mua tại phòng khám" style={{ margin: '8px 0' }}>
                          <Checkbox.Group
                            style={{ width: '100%' }}
                            disabled={locked}
                            value={rxItems.filter((i: any) => i.purchased && i.clinicQuantity > 0).map((i: any) => i.id)}
                            onChange={(ids) => togglePurchase(ids as number[])}
                          >
                            <Space orientation="vertical" style={{ width: '100%' }}>
                              {rxItems.map((i: any) => (
                                <Checkbox key={i.id} value={i.id} disabled={i.clinicQuantity === 0 || locked}>
                                  {i.medicine.name} {i.medicine.strength} · {i.clinicQuantity} {i.medicine.unit} × {money(i.unitPrice ?? i.medicine.price)}
                                  {i.outsideQuantity > 0 && <Tag color="orange" style={{ marginLeft: 6 }}>thiếu kho, mua ngoài {i.outsideQuantity}</Tag>}
                                </Checkbox>
                              ))}
                            </Space>
                          </Checkbox.Group>
                          <div style={{ marginTop: 8 }}>
                            <Button size="small" loading={busy === 'purchase'} disabled={locked} onClick={() => togglePurchase(rxItems.filter((i: any) => i.clinicQuantity > 0).map((i: any) => i.id))}>Mua tất cả</Button>{' '}
                            <Button size="small" loading={busy === 'purchase'} disabled={locked} onClick={() => togglePurchase([])}>Không mua thuốc</Button>
                          </div>
                        </Card>
                      )}
                      <Table
                        size="small"
                        rowKey="id"
                        pagination={false}
                        dataSource={selected.items}
                        columns={[
                          { title: 'Khoản', dataIndex: 'name' },
                          { title: 'SL', dataIndex: 'quantity', width: 60 },
                          { title: 'Đơn giá', dataIndex: 'unitPrice', render: money, align: 'right' },
                          { title: 'Thành tiền', render: (_: any, i: any) => money(i.quantity * i.unitPrice), align: 'right' },
                        ]}
                        summary={() => (
                          <>
                            <Table.Summary.Row>
                              <Table.Summary.Cell index={0} colSpan={3} align="right">Tổng</Table.Summary.Cell>
                              <Table.Summary.Cell index={1} align="right">{money(selected.total)}</Table.Summary.Cell>
                            </Table.Summary.Row>
                            <Table.Summary.Row>
                              <Table.Summary.Cell index={0} colSpan={3} align="right">Giảm giá</Table.Summary.Cell>
                              <Table.Summary.Cell index={1} align="right">
                                <MoneyInput
                                  key={selected.id}
                                  size="small"
                                  max={selected.total}
                                  step={10000}
                                  disabled={!!busy}
                                  value={discountDraft}
                                  onChange={(v) => setDiscountDraft(Math.min(selected.total, Number(v) || 0))}
                                  onBlur={handleDiscountBlur}
                                  style={{ width: 140 }}
                                />
                              </Table.Summary.Cell>
                            </Table.Summary.Row>
                            <Table.Summary.Row>
                              <Table.Summary.Cell index={0} colSpan={3} align="right"><b>Phải thu</b></Table.Summary.Cell>
                              <Table.Summary.Cell index={1} align="right"><b style={{ fontSize: 18, color: '#0f766e' }}>{money(Math.max(0, selected.total - discountDraft))}</b></Table.Summary.Cell>
                            </Table.Summary.Row>
                          </>
                        )}
                      />
                      <Space wrap style={{ marginTop: 16, width: '100%', justifyContent: 'flex-end' }}>
                        {selected.type === 'LAB' && (
                          <Popconfirm key={`cancel-${selected.id}`} title="Bệnh nhân không đồng ý làm cận lâm sàng? Hủy chỉ định." onConfirm={cancelLab}>
                            <Button danger loading={busy === 'cancel'} disabled={locked}>Hủy chỉ định</Button>
                          </Popconfirm>
                        )}
                        <Button icon={<QrcodeOutlined />} size="large" loading={busy === 'vnpay'} disabled={locked} onClick={openVnpay}>
                          Thanh toán VNPAY
                        </Button>
                        {/* key theo hóa đơn: danh sách tự tải lại mà đổi hóa đơn đang chọn thì hộp xác nhận phải đóng. */}
                        <Popconfirm key={`pay-${selected.id}`} title={`Xác nhận đã nhận ${money(Math.max(0, selected.total - discountDraft))} tiền mặt?`} onConfirm={pay}>
                          <Button type="primary" size="large" icon={<DollarOutlined />} loading={busy === 'pay'} disabled={locked}>
                            Thu tiền mặt
                          </Button>
                        </Popconfirm>
                      </Space>
                    </Card>
                  )}
                </Col>
              </Row>
            ),
          },
          {
            key: 'paid',
            label: 'Đã thu hôm nay',
            children: (
              <Table
                rowKey="id"
                size="small"
                loading={!paid}
                dataSource={paid}
                scroll={{ x: 700 }}
                columns={[
                  { title: 'Số HĐ', render: (_, i) => `HD${String(i.id).padStart(6, '0')}` },
                  { title: 'Bệnh nhân', render: (_, i) => i.visit.patient.fullName },
                  { title: 'Loại', render: (_, i) => INVOICE_TYPE[i.type] },
                  { title: 'Thu lúc', render: (_, i) => fmtDateTime(i.paidAt) },
                  { title: 'Số tiền', render: (_, i) => money(i.total - i.discount), align: 'right' },
                  { title: '', render: (_, i) => <Button size="small" icon={<PrinterOutlined />} onClick={() => setPrinting(i)}>In</Button> },
                ]}
                summary={() => (
                  <Table.Summary.Row>
                    <Table.Summary.Cell index={0} colSpan={4} align="right"><b>Tổng thu cả ngày</b></Table.Summary.Cell>
                    <Table.Summary.Cell index={1} align="right"><b>{money(totalPaidToday)}</b></Table.Summary.Cell>
                    <Table.Summary.Cell index={2} />
                  </Table.Summary.Row>
                )}
              />
            ),
          },
        ]}
      />
      {vnpay && (
        <VnpayModal
          invoice={vnpay}
          onClose={() => setVnpay(null)}
          onPaid={async () => {
            const id = vnpay.id;
            setVnpay(null);
            message.success('VNPAY xác nhận đã thanh toán');
            load();
            try {
              setPrinting(await get(`/reception/invoices/${id}`));
            } catch (e) {
              message.error(errorMessage(e));
            }
          }}
        />
      )}
      <PrintModal open={!!printing} onClose={() => setPrinting(null)} title="Hóa đơn">
        {printing && <InvoiceDoc invoice={printing} />}
      </PrintModal>
    </>
  );
}

/**
 * LT6 thanh toán VNPAY: tạo đường dẫn có chữ ký, khách thanh toán trên trang VNPAY;
 * hóa đơn chỉ chuyển "đã thu" khi máy chủ nhận IPN hợp lệ. Màn hình này chờ tín hiệu đó.
 */
function VnpayModal({ invoice, onClose, onPaid }: { invoice: any; onClose: () => void; onPaid: () => void }) {
  const { message } = App.useApp();
  const [link, setLink] = useState<{ url: string; txnRef: string; amount: number; expiresAt: string; mock: boolean }>();
  const [error, setError] = useState<string>();
  const [state, setState] = useState<string>('PENDING');
  const [left, setLeft] = useState(0);
  const paidCalled = useRef(false);
  const checking = useRef(false);
  const createReqRef = useRef(0);

  const create = useCallback(async () => {
    const reqId = ++createReqRef.current;
    setError(undefined);
    setState('PENDING');
    setLink(undefined);
    try {
      const res = await post('/payments/vnpay/create', { invoiceId: invoice.id });
      if (reqId === createReqRef.current) setLink(res);
    } catch (e) {
      if (reqId === createReqRef.current) setError(errorMessage(e));
    }
  }, [invoice.id]);

  // Tránh StrictMode tạo 2 giao dịch trùng khi vừa mở modal (giao dịch đầu sẽ bị đánh EXPIRED).
  useEffect(() => {
    const t = window.setTimeout(() => { create(); }, 0);
    return () => {
      window.clearTimeout(t);
      createReqRef.current++;
    };
  }, [create]);

  const check = useCallback(async () => {
    if (!link || checking.current || paidCalled.current) return;
    checking.current = true;
    try {
      const st = await get('/payments/vnpay/status', { txnRef: link.txnRef });
      // Xét trạng thái của chính giao dịch này: hóa đơn có thể đã thu bằng cách khác trong khi tiền VNPAY cần hoàn.
      if (st.status === 'SUCCESS') {
        if (!paidCalled.current) {
          paidCalled.current = true;
          onPaid();
        }
      } else {
        setState(st.status);
      }
    } catch {
      /* bỏ qua, thử lại lần sau */
    } finally {
      checking.current = false;
    }
  }, [link, onPaid]);
  useLive(['billing'], check);
  useInterval(check, 5000);
  useEffect(() => {
    if (!link) return;
    const tick = () => setLeft(Math.max(0, Math.floor((new Date(link.expiresAt).getTime() - Date.now()) / 1000)));
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [link]);

  const expired = !!link && (left === 0 || state === 'EXPIRED');
  const needsRefund = state === 'SUCCESS_NEEDS_REFUND';
  const failed = state === 'FAILED';
  const blocked = expired || failed || needsRefund;

  return (
    <Modal open title={`Thanh toán VNPAY · HD${String(invoice.id).padStart(6, '0')}`} onCancel={onClose} footer={null} width={520} destroyOnHidden>
      {error ? (
        <Result status="error" title="Không tạo được giao dịch" subTitle={error} extra={<Button onClick={create}>Thử lại</Button>} />
      ) : !link ? (
        <div style={{ textAlign: 'center', padding: 32 }}><Spin /></div>
      ) : (
        <Space orientation="vertical" style={{ width: '100%' }} size="middle">
          {link.mock && (
            <Alert type="warning" showIcon title="Đang dùng cổng VNPAY giả lập" description="Chưa cấu hình mã TmnCode của VNPAY sandbox. Cổng giả lập ký và gửi IPN giống VNPAY thật để thử luồng." />
          )}
          <Row gutter={16}>
            <Col span={12}><Statistic title="Số tiền" value={money(link.amount)} /></Col>
            <Col span={12}><Statistic title="Đường dẫn hết hạn sau" value={`${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`} styles={{ content: { color: left < 120 ? '#dc2626' : undefined } }} /></Col>
          </Row>
          <Typography.Text type="secondary">Mã giao dịch: {link.txnRef}</Typography.Text>
          {needsRefund && (
            <Alert
              type="error"
              showIcon
              title="Giao dịch đã trừ tiền nhưng không khớp hóa đơn — cần đối soát hoàn tiền"
              description="Hóa đơn vừa đổi số tiền, đã thu cách khác hoặc thiếu tồn kho lúc VNPAY xác nhận. Báo quản trị viên hoàn tiền ở trang Hóa đơn, tab Cần hoàn VNPAY."
            />
          )}
          {failed && <Alert type="error" showIcon title="Giao dịch không thành công hoặc khách đã hủy. Tạo đường dẫn mới để thử lại." />}
          {expired && !needsRefund && <Alert type="error" showIcon title="Đường dẫn đã hết hạn hoặc bị thay thế bởi thao tác khác. Tạo đường dẫn mới." />}
          <Space wrap>
            <Button type="primary" size="large" icon={<ExportOutlined />} href={link.url} target="_blank" disabled={blocked}>
              Mở trang thanh toán
            </Button>
            <Button
              onClick={async () => {
                try {
                  if (!navigator.clipboard?.writeText) throw new Error('clipboard unavailable');
                  await navigator.clipboard.writeText(link.url);
                  message.success('Đã sao chép đường dẫn thanh toán');
                } catch {
                  message.error('Không sao chép được, hãy copy thủ công');
                }
              }}
            >
              Sao chép đường dẫn
            </Button>
            {(expired || failed) && !needsRefund && <Button onClick={create}>Tạo đường dẫn mới</Button>}
          </Space>
          {!blocked && (
            <Alert type="info" showIcon icon={<Spin size="small" />} title="Đang chờ VNPAY xác nhận (IPN)…" description="Hóa đơn tự chuyển sang đã thu khi máy chủ nhận được xác nhận hợp lệ từ VNPAY. Không cần bấm gì thêm." />
          )}
        </Space>
      )}
    </Modal>
  );
}
