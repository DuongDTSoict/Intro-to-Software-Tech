import { useState } from 'react';
import { Button, Collapse, Descriptions, Empty, List, Space, Table, Tag, Typography } from 'antd';
import { FileTextOutlined, PaperClipOutlined, PrinterOutlined } from '@ant-design/icons';
import { fmtDate, fmtDateTime, money, rxUsageText, viNum } from '../format';
import { INVOICE_STATUS, INVOICE_TYPE, RX_STATUS, StatusTag } from '../labels';
import { blobErrorMessage, openProtectedFile } from '../api';
import { App } from 'antd';
import { PrescriptionDoc, PrintModal } from './Prints';

function safeJsonArray(raw?: string | null): any[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function RecordView({ record, compact }: { record: any; compact?: boolean }) {
  if (!record) return <Typography.Text type="secondary">Chưa có bệnh án</Typography.Text>;
  const addenda = safeJsonArray(record.addenda);
  return (
    <>
      <Descriptions size="small" column={compact ? 2 : { xs: 1, sm: 2, md: 4 }} bordered layout={compact ? 'vertical' : 'horizontal'}>
        <Descriptions.Item label="Mạch">{record.pulse ?? '—'} l/p</Descriptions.Item>
        <Descriptions.Item label="Nhiệt độ">{viNum(record.temperature)} °C</Descriptions.Item>
        <Descriptions.Item label="Huyết áp">{record.bloodPressure ?? '—'}</Descriptions.Item>
        <Descriptions.Item label="Cân nặng">{viNum(record.weight)} kg</Descriptions.Item>
        <Descriptions.Item label="Triệu chứng" span={compact ? 2 : 4}>{record.symptoms || '—'}</Descriptions.Item>
        <Descriptions.Item label="Chẩn đoán" span={compact ? 2 : 4}>
          {record.icd10 && <Tag>{record.icd10}</Tag>} {record.diagnosis || '—'}
        </Descriptions.Item>
        <Descriptions.Item label="Lời dặn" span={compact ? 2 : 4}>{record.advice || '—'}</Descriptions.Item>
      </Descriptions>
      {addenda.length > 0 && (
        <List
          size="small"
          header={<b>Bổ sung sau khi khóa</b>}
          dataSource={addenda}
          renderItem={(a: any) => (
            <List.Item>
              <div>
                <Typography.Text type="secondary">{fmtDateTime(a.at)} · {a.by} · Lý do: {a.reason}</Typography.Text>
                <div>{a.text}</div>
              </div>
            </List.Item>
          )}
        />
      )}
    </>
  );
}

export function LabResults({ orders }: { orders: any[] }) {
  const { message } = App.useApp();
  if (!orders?.length) return null;
  return (
    <List
      size="small"
      bordered
      dataSource={orders}
      renderItem={(o: any) => (
        <List.Item
          extra={
            o.attachment && (
              <Button size="small" icon={<PaperClipOutlined />} onClick={() => openProtectedFile(`/files/lab/${o.id}`).catch(async (e) => message.error(await blobErrorMessage(e)))}>
                Tệp
              </Button>
            )
          }
        >
          <List.Item.Meta
            title={o.service.name}
            description={
              o.status === 'DONE' ? (
                <>
                  {o.resultValues && <div style={{ whiteSpace: 'pre-wrap' }}>{o.resultValues}</div>}
                  <div>
                    <b>Kết luận:</b> {o.conclusion}
                  </div>
                  <Typography.Text type="secondary">Trả kết quả {fmtDateTime(o.resultAt)}</Typography.Text>
                </>
              ) : (
                <Typography.Text type="secondary">Chưa có kết quả</Typography.Text>
              )
            }
          />
        </List.Item>
      )}
    />
  );
}

export function RxTable({ rx }: { rx: any }) {
  return (
    <Table
      size="small"
      rowKey="id"
      pagination={false}
      dataSource={rx.items}
      columns={[
        { title: 'Thuốc', render: (_, it: any) => <>{it.medicine.name} {it.medicine.strength} <Typography.Text type="secondary">({it.medicine.activeIngredient})</Typography.Text></> },
        { title: 'Cách dùng', render: (_, it: any) => rxUsageText(it) },
        { title: 'SL', render: (_, it: any) => <>{it.quantity} {it.medicine.unit}{it.outsideQuantity > 0 && <Tag color="orange" style={{ marginLeft: 6 }}>mua ngoài {it.outsideQuantity}</Tag>}</> },
      ]}
    />
  );
}

/** Danh sách các lượt khám (BN6 cho bệnh nhân, BS2 cho bác sĩ). */
export default function VisitHistory({ visits, patient, showInvoices, compact }: { visits: any[]; patient: any; showInvoices?: boolean; compact?: boolean }) {
  const [printing, setPrinting] = useState<any>(null);
  if (!visits.length) return <Empty description="Chưa có lượt khám nào" />;
  return (
    <>
      <Collapse
        defaultActiveKey={visits[0] ? [String(visits[0].id)] : []}
        items={visits.map((v) => ({
          key: String(v.id),
          label: (
            <Space wrap>
              <b>{fmtDate(v.date)}</b>
              <span>{v.doctor?.specialty?.name}</span>
              <span className="muted">BS {v.doctor?.fullName}</span>
              {v.record?.diagnosis && <Tag color="cyan">{v.record.diagnosis}</Tag>}
            </Space>
          ),
          children: (
            <Space orientation="vertical" style={{ width: '100%' }} size="middle">
              <RecordView record={v.record} compact={compact} />
              {v.labOrders?.length > 0 && (
                <div>
                  <Typography.Title level={5}>Kết quả cận lâm sàng</Typography.Title>
                  <LabResults orders={v.labOrders} />
                </div>
              )}
              {v.prescription && (
                <div>
                  <Space style={{ marginBottom: 8 }}>
                    <Typography.Title level={5} style={{ margin: 0 }}>
                      <FileTextOutlined /> Đơn thuốc
                    </Typography.Title>
                    <StatusTag map={RX_STATUS} value={v.prescription.status} />
                    <Button size="small" icon={<PrinterOutlined />} onClick={() => setPrinting(v)}>
                      In / tải PDF
                    </Button>
                  </Space>
                  <RxTable rx={v.prescription} />
                </div>
              )}
              {showInvoices && v.invoices?.length > 0 && (
                <div>
                  <Typography.Title level={5}>Hóa đơn</Typography.Title>
                  {v.invoices.map((inv: any) => (
                    <div key={inv.id}>
                      HD{String(inv.id).padStart(6, '0')} · {INVOICE_TYPE[inv.type]} · {money(inv.total - inv.discount)} <StatusTag map={INVOICE_STATUS} value={inv.status} />
                    </div>
                  ))}
                </div>
              )}
            </Space>
          ),
        }))}
      />
      <PrintModal open={!!printing} onClose={() => setPrinting(null)} title="Đơn thuốc">
        {printing && <PrescriptionDoc visit={printing} patient={patient} />}
      </PrintModal>
    </>
  );
}
