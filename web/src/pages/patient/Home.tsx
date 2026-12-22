import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Alert, App, Button, Card, Col, Empty, List, Row, Space, Statistic, Steps, Tag, Typography } from 'antd';
import { CalendarOutlined, ReloadOutlined } from '@ant-design/icons';
import dayjs from 'dayjs';
import { errorMessage, get } from '../../api';
import { useAuth } from '../../auth';
import { useInterval } from '../../format';
import { isDeferred, LAB_STATUS, StatusTag, VISIT_STATUS } from '../../labels';
import { PageHeader } from '../../components/AppLayout';
import { useLive } from '../../live';

const FLOW = ['WAITING', 'IN_EXAM', 'AWAITING_PAYMENT', 'AWAITING_DISPENSE', 'COMPLETED'];
const stepOf = (s: string) => {
  if (s === 'AWAITING_LAB_PAYMENT' || s === 'AWAITING_RESULTS') return 1;
  const i = FLOW.indexOf(s);
  return i < 0 ? 0 : i;
};

const HINT: Record<string, string> = {
  WAITING: 'Vui lòng chờ gọi tên trước phòng khám.',
  IN_EXAM: 'Bạn đang được khám.',
  AWAITING_LAB_PAYMENT: 'Bác sĩ đã chỉ định cận lâm sàng. Vui lòng đến quầy lễ tân đóng phí trước khi làm.',
  AWAITING_RESULTS: 'Đã đóng phí. Vui lòng đến phòng thực hiện bên dưới. Có kết quả, bạn quay lại đúng phòng khám cũ, không cần lấy số mới.',
  AWAITING_PAYMENT: 'Khám xong. Vui lòng đến quầy lễ tân thanh toán.',
  AWAITING_DISPENSE: 'Đã thanh toán. Vui lòng đến quầy thuốc nhận thuốc.',
  COMPLETED: 'Lượt khám đã hoàn tất. Xem đơn thuốc và kết quả trong Lịch sử khám.',
  CANCELLED: 'Lượt khám đã hủy.',
};

/** BN5 Theo dõi trạng thái: số phòng, số thứ tự, số người chờ trước. */
export default function PatientHome() {
  const { message } = App.useApp();
  const { user } = useAuth();
  const [data, setData] = useState<{ appointments: any[]; visits: any[] }>();
  const load = useCallback(() => {
    get('/me/status')
      .then(setData)
      .catch((e) => { message.error(errorMessage(e)); setData({ appointments: [], visits: [] }); });
  }, [message]);
  useEffect(() => {
    load();
  }, [load]);
  useLive(['queue', 'appointments'], load);
  useInterval(load, 60000);

  return (
    <>
      <PageHeader
        title={`Xin chào, ${user?.name}`}
        extra={
          <>
            <Button icon={<ReloadOutlined />} onClick={load} />
            <Link to="/benh-nhan/dat-lich">
              <Button type="primary" icon={<CalendarOutlined />}>
                Đặt lịch khám
              </Button>
            </Link>
          </>
        }
      />
      {data?.visits.map((v) => (
        <Card key={v.id} style={{ marginBottom: 16 }} title={<Space wrap>Lượt khám hôm nay · {v.patient.fullName}<StatusTag map={VISIT_STATUS} value={v.status} /></Space>}>
          <Row gutter={[16, 16]} align="middle">
            <Col xs={12} md={6}>
              <Typography.Text type="secondary">Số thứ tự</Typography.Text>
              <div className="queue-number">{v.queueNo}</div>
            </Col>
            <Col xs={12} md={6}>
              <Statistic title="Phòng" value={v.room.code} />
            </Col>
            <Col xs={12} md={6}>
              <Statistic title="Người chờ trước bạn" value={v.status === 'WAITING' && !isDeferred(v.priority) ? v.peopleAhead : '—'} />
              {v.status === 'WAITING' && !isDeferred(v.priority) && v.priorityAhead > 0 && (
                <Typography.Text type="secondary" style={{ fontSize: 12 }}>
                  Gồm {v.priorityAhead} người được ưu tiên gọi trước (cấp cứu, quay lại sau cận lâm sàng hoặc có lịch hẹn)
                </Typography.Text>
              )}
            </Col>
            <Col xs={12} md={6}>
              <Statistic title="Bác sĩ" value={v.doctor.fullName} styles={{ content: { fontSize: 16 } }} />
            </Col>
          </Row>
          <Alert style={{ margin: '16px 0' }} type={v.status === 'COMPLETED' ? 'success' : 'info'} showIcon title={v.status === 'WAITING' && isDeferred(v.priority) ? 'Lượt khám đang tạm hoãn. Khi quay lại, bạn báo bác sĩ hoặc lễ tân để được gọi vào.' : HINT[v.status]} />
          {v.labOrders.length > 0 && v.status !== 'COMPLETED' && (
            <List
              size="small"
              header={<b>Cận lâm sàng</b>}
              dataSource={v.labOrders}
              renderItem={(o: any) => (
                <List.Item extra={<StatusTag map={LAB_STATUS} value={o.status} />}>
                  {o.service.name} {o.room && <Tag>Phòng {o.room.code}</Tag>}
                </List.Item>
              )}
            />
          )}
          {v.status !== 'CANCELLED' && (
            <Steps
              size="small"
              current={stepOf(v.status)}
              status={v.status === 'COMPLETED' ? 'finish' : 'process'}
              items={[{ title: 'Chờ khám' }, { title: 'Khám & cận lâm sàng' }, { title: 'Thanh toán' }, { title: 'Nhận thuốc' }, { title: 'Hoàn tất' }]}
              responsive
            />
          )}
        </Card>
      ))}
      <Card title="Lịch hẹn sắp tới">
        {data && data.appointments.length === 0 ? (
          <Empty description="Bạn chưa có lịch hẹn nào">
            <Link to="/benh-nhan/dat-lich">
              <Button type="primary">Đặt lịch ngay</Button>
            </Link>
          </Empty>
        ) : (
          <List
            loading={!data}
            dataSource={data?.appointments ?? []}
            renderItem={(a: any) => (
              <List.Item>
                <List.Item.Meta
                  avatar={
                    <div style={{ textAlign: 'center', width: 56, background: '#f0fdfa', borderRadius: 8, padding: 6 }}>
                      <div style={{ fontSize: 12, textTransform: 'capitalize' }}>{dayjs(a.date.slice(0, 10)).format('ddd')}</div>
                      <b style={{ fontSize: 18 }}>{dayjs(a.date.slice(0, 10)).format('DD/MM')}</b>
                    </div>
                  }
                  title={`${a.slot} · BS ${a.doctor.fullName}`}
                  description={`${a.doctor.specialty?.name} · ${a.patient.fullName}${a.reason ? ' · ' + a.reason : ''}`}
                />
              </List.Item>
            )}
          />
        )}
      </Card>
    </>
  );
}
