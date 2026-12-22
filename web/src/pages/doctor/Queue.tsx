import { useCallback, useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { App, Button, Card, Col, Empty, Row, Statistic, Table, Tag } from 'antd';
import { ReloadOutlined, SoundOutlined } from '@ant-design/icons';
import { errorMessage, get, post } from '../../api';
import { fmtDate, fmtTime, patientLine, today, useInterval } from '../../format';
import { isDeferred, PRIORITY, StatusTag, VISIT_STATUS } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import { useLive } from '../../live';

/** BS1 Xem danh sách chờ và gọi bệnh nhân tiếp theo. */
export default function DoctorQueue() {
  const { message } = App.useApp();
  const nav = useNavigate();
  const [data, setData] = useState<{ waiting: any[]; others: any[] }>();
  const [callingKey, setCallingKey] = useState<string>('');
  const load = useCallback(() => {
    get('/doctor/queue')
      .then(setData)
      .catch((e) => { message.error(errorMessage(e)); setData({ waiting: [], others: [] }); });
  }, [message]);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['queue', 'lab'], load);
  useInterval(load, 60000);

  const call = async (id?: number) => {
    const key = id ? String(id) : 'next';
    if (callingKey) return;
    setCallingKey(key);
    try {
      const v = id ? await post(`/doctor/visits/${id}/call`) : await post('/doctor/call-next');
      nav(`/bac-si/kham/${v.id}`);
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setCallingKey('');
    }
  };

  const inExam = data?.others.find((v) => v.status === 'IN_EXAM');
  const callable = data?.waiting.some((v) => !isDeferred(v.priority));
  const patientCell = (v: any) => (
    <>
      <b>{v.patient.fullName}</b>
      <div className="muted">
        {patientLine(v.patient)}
        {v.status === 'WAITING' && v.date.slice(0, 10) < today() && <Tag color="orange" style={{ marginLeft: 6 }}>Khám dở từ {fmtDate(v.date)}</Tag>}
        {v.patient.allergies && <Tag color="red" style={{ marginLeft: 6 }}>Dị ứng</Tag>}
      </div>
    </>
  );

  return (
    <>
      <PageHeader
        title="Danh sách chờ hôm nay"
        extra={
          <>
            <Button icon={<ReloadOutlined />} onClick={load} />
            <Button type="primary" size="large" icon={<SoundOutlined />} loading={callingKey === 'next'} disabled={!callable || !!inExam || !!callingKey} onClick={() => call()}>
              Gọi bệnh nhân tiếp theo
            </Button>
          </>
        }
      />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={8}><Card size="small"><Statistic title="Đang chờ" value={data?.waiting.length ?? 0} /></Card></Col>
        <Col xs={8}><Card size="small"><Statistic title="Chờ kết quả CLS" value={data?.others.filter((v) => ['AWAITING_LAB_PAYMENT', 'AWAITING_RESULTS'].includes(v.status)).length ?? 0} /></Card></Col>
        <Col xs={8}><Card size="small"><Statistic title="Đã khám xong" value={data?.others.filter((v) => ['AWAITING_PAYMENT', 'AWAITING_DISPENSE', 'COMPLETED'].includes(v.status)).length ?? 0} /></Card></Col>
      </Row>
      {inExam && (
        <Card style={{ marginBottom: 16, borderColor: '#0f766e' }} size="small">
          <Row align="middle" justify="space-between" gutter={12}>
            <Col>
              <Tag color="geekblue">Đang khám</Tag> Số {inExam.queueNo} · <b>{inExam.patient.fullName}</b>
              {inExam.date.slice(0, 10) < today() && <Tag color="orange" style={{ marginLeft: 6 }}>Chưa kết thúc từ {fmtDate(inExam.date)}</Tag>}
            </Col>
            <Col>
              <Button type="primary" onClick={() => nav(`/bac-si/kham/${inExam.id}`)}>Mở màn hình khám</Button>
            </Col>
          </Row>
        </Card>
      )}
      <Card title="Hàng chờ (theo thứ tự gọi)" size="small" style={{ marginBottom: 16 }}>
        <Table
          rowKey="id"
          size="small"
          loading={!data}
          dataSource={data?.waiting}
          pagination={false}
          locale={{ emptyText: <Empty description="Không có bệnh nhân chờ" /> }}
          scroll={{ x: 640 }}
          columns={[
            { title: '#', render: (_, __, i) => i + 1, width: 40 },
            { title: 'Số', dataIndex: 'queueNo', render: (n) => <b style={{ fontSize: 16 }}>{n}</b>, width: 60 },
            { title: 'Bệnh nhân', render: (_, v) => patientCell(v) },
            { title: 'Ưu tiên', render: (_, v) => <StatusTag map={PRIORITY} value={v.priority} /> },
            { title: 'Hẹn', render: (_, v) => v.appointment?.slot ?? '—', width: 70 },
            { title: 'Đến lúc', render: (_, v) => fmtTime(v.arrivedAt), width: 80 },
            { title: '', render: (_, v) => <Button size="small" loading={callingKey === String(v.id)} disabled={!!inExam || !!callingKey} onClick={() => call(v.id)}>Gọi vào</Button> },
          ]}
        />
      </Card>
      <Card title="Các lượt khác hôm nay" size="small">
        <Table
          rowKey="id"
          size="small"
          dataSource={data?.others}
          pagination={{ pageSize: 10 }}
          scroll={{ x: 560 }}
          onRow={(v) => ({ onClick: () => nav(`/bac-si/kham/${v.id}`), style: { cursor: 'pointer' } })}
          columns={[
            { title: 'Số', dataIndex: 'queueNo', width: 60 },
            { title: 'Bệnh nhân', render: (_, v) => patientCell(v) },
            { title: 'Trạng thái', render: (_, v) => <StatusTag map={VISIT_STATUS} value={v.status} /> },
          ]}
        />
      </Card>
    </>
  );
}
