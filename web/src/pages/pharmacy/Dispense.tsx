import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, App, Button, Card, Checkbox, Col, Descriptions, Empty, List, Popconfirm, Row, Segmented, Table, Tag, Typography } from 'antd';
import { ReloadOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { ageText, fmtDate, fmtDateTime, genderText, rxUsageText, useInterval } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import { useLive } from '../../live';

/** DS1 Xem đơn chờ phát, DS2 Phát thuốc. */
export default function Dispense() {
  const { message, modal } = App.useApp();
  const [tab, setTab] = useState<'PAID' | 'DISPENSED'>('PAID');
  const [rows, setRows] = useState<any[]>();
  const [selectedId, setSelectedId] = useState<number>();
  const [checked, setChecked] = useState<number[]>([]);
  const [dispensing, setDispensing] = useState(false);
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    get('/pharmacy/prescriptions', { status: tab })
      .then((data) => { if (req === reqRef.current) setRows(data); })
      .catch((e) => { if (req === reqRef.current) { message.error(errorMessage(e)); setRows([]); } });
  }, [tab, message]);
  useEffect(() => {
    setRows(undefined);
    load();
  }, [load]);
  useLive(['pharmacy'], load);
  useInterval(load, 60000);

  const rx = rows?.find((r) => r.id === selectedId) ?? rows?.[0];
  const items = rx?.items.filter((i: any) => i.purchased && i.clinicQuantity > 0) ?? [];
  useEffect(() => setChecked([]), [rx?.id]);

  const dispense = async () => {
    if (!rx || dispensing) return;
    setDispensing(true);
    try {
      const r = await post(`/pharmacy/prescriptions/${rx.id}/dispense`);
      modal.success({
        title: 'Đã phát thuốc',
        content: (
          <List size="small" dataSource={r.picked} renderItem={(p: any) => <List.Item>{p.medicine} · lô {p.lotNo} (HSD {fmtDate(p.expiry)}) · {p.quantity}</List.Item>} />
        ),
      });
      setSelectedId(undefined);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setDispensing(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Phát thuốc"
        extra={
          <>
            <Segmented value={tab} onChange={(v) => setTab(v as any)} options={[{ value: 'PAID', label: 'Chờ phát' }, { value: 'DISPENSED', label: 'Đã phát' }]} />
            <Button icon={<ReloadOutlined />} onClick={load} />
          </>
        }
      />
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={9}>
          <Card size="small" title={tab === 'PAID' ? `Đơn đã thu tiền (${rows?.length ?? 0})` : 'Đơn đã phát gần đây'}>
            <List
              loading={!rows}
              dataSource={rows ?? []}
              locale={{ emptyText: <Empty description="Không có đơn" /> }}
              renderItem={(r: any) => (
                <List.Item onClick={() => setSelectedId(r.id)} style={{ cursor: 'pointer', background: rx?.id === r.id ? '#f0fdfa' : undefined, paddingInline: 8, borderRadius: 6 }}>
                  <List.Item.Meta
                    title={<>{r.visit.patient.fullName} {r.visit.patient.allergies && <Tag color="red">Dị ứng</Tag>}</>}
                    description={`${r.visit.patient.code} · DT${String(r.id).padStart(6, '0')} · ${fmtDateTime(r.createdAt)}`}
                  />
                </List.Item>
              )}
            />
          </Card>
        </Col>
        <Col xs={24} lg={15}>
          {!rx ? (
            <Card><Empty description="Chọn một đơn thuốc" /></Card>
          ) : (
            <Card size="small" title={`Đơn thuốc DT${String(rx.id).padStart(6, '0')}`}>
              {rx.visit.patient.allergies && <Alert type="error" showIcon style={{ marginBottom: 12 }} title={<>Bệnh nhân dị ứng: <b>{rx.visit.patient.allergies}</b></>} />}
              <Descriptions size="small" column={{ xs: 1, md: 2 }} style={{ marginBottom: 12 }}>
                <Descriptions.Item label="Bệnh nhân">{rx.visit.patient.fullName} · {genderText(rx.visit.patient.gender)} {ageText(rx.visit.patient.dob)}</Descriptions.Item>
                <Descriptions.Item label="Bác sĩ kê">{rx.visit.doctor.fullName}</Descriptions.Item>
                <Descriptions.Item label="Chẩn đoán" span={2}>{rx.visit.record?.diagnosis} {rx.visit.record?.icd10 && <Tag>{rx.visit.record.icd10}</Tag>}</Descriptions.Item>
                {rx.note && <Descriptions.Item label="Ghi chú" span={2}>{rx.note}</Descriptions.Item>}
              </Descriptions>
              <Table
                size="small"
                rowKey="id"
                pagination={false}
                dataSource={tab === 'PAID' ? items : rx.items}
                columns={[
                  ...(tab === 'PAID'
                    ? [{ title: 'Đã soạn', width: 70, render: (_: any, i: any) => <Checkbox checked={checked.includes(i.id)} onChange={(e) => setChecked((c) => (e.target.checked ? [...c, i.id] : c.filter((x) => x !== i.id)))} /> }]
                    : []),
                  { title: 'Thuốc', render: (_: any, i: any) => <><b>{i.medicine.name} {i.medicine.strength}</b><div className="muted">{i.medicine.activeIngredient}</div></> },
                  { title: 'Số lượng phát', render: (_: any, i: any) => (!i.purchased || i.clinicQuantity === 0 ? <Tag>Không mua tại PK</Tag> : <b>{i.clinicQuantity} {i.medicine.unit}</b>) },
                  { title: 'Cách dùng', render: (_: any, i: any) => rxUsageText(i) },
                  { title: 'Ghi chú', render: (_: any, i: any) => <>{i.outsideQuantity > 0 && <Tag color="orange">mua ngoài {i.outsideQuantity}</Tag>}{i.overrideReason && <Tag color="gold" title={i.overrideReason}>BS đã ghi lý do cảnh báo</Tag>}</> },
                ]}
              />
              {tab === 'PAID' && (
                <div style={{ marginTop: 16, display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
                  <Typography.Text type="secondary">Hệ thống tự chọn lô có hạn dùng gần nhất; lô hết hạn không được phát.</Typography.Text>
                  <Popconfirm title="Xác nhận đã đối chiếu đơn và phát đủ thuốc?" onConfirm={dispense} disabled={checked.length !== items.length || dispensing}>
                    <Button type="primary" size="large" loading={dispensing} disabled={checked.length !== items.length || dispensing}>
                      Xác nhận phát thuốc ({checked.length}/{items.length})
                    </Button>
                  </Popconfirm>
                </div>
              )}
            </Card>
          )}
        </Col>
      </Row>
    </>
  );
}
