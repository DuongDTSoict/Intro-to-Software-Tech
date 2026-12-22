import { useCallback, useEffect, useRef, useState } from 'react';
import { App, Button, Card, Col, DatePicker, Row, Segmented, Space, Statistic, Table } from 'antd';
import { DownloadOutlined } from '@ant-design/icons';
import dayjs, { Dayjs } from 'dayjs';
import { blobErrorMessage, errorMessage, get, api } from '../../api';
import { fmtDate, money } from '../../format';
import { PageHeader } from '../../components/AppLayout';
import { DATE_FORMATS } from '../../components/DateInput';
import ColumnChart from '../../components/ColumnChart';

const KIND: Record<string, string> = { EXAM: 'Khám', LAB: 'Cận lâm sàng', MEDICINE: 'Thuốc' };

/** Xuất CSV (mở được bằng Excel, có BOM để giữ tiếng Việt). */
function downloadCsv(name: string, header: string[], rows: (string | number)[][]) {
  const esc = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [header, ...rows].map((r) => r.map(esc).join(',')).join('\r\n');
  const a = document.createElement('a');
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
}

/** QT5 Báo cáo thống kê: doanh thu, số lượt khám theo ngày, bác sĩ, dịch vụ. */
export default function Dashboard() {
  const { message } = App.useApp();
  const [range, setRange] = useState<[Dayjs, Dayjs]>([dayjs().subtract(13, 'day'), dayjs()]);
  const [s, setS] = useState<any>();
  const [loading, setLoading] = useState(false);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const reqRef = useRef(0);

  const load = useCallback(() => {
    const req = ++reqRef.current;
    setLoading(true);
    get('/admin/stats', { from: range[0].format('YYYY-MM-DD'), to: range[1].format('YYYY-MM-DD') })
      .then((data) => { if (req === reqRef.current) setS(data); })
      .catch((e) => { if (req === reqRef.current) message.error(errorMessage(e)); })
      .finally(() => { if (req === reqRef.current) setLoading(false); });
  }, [range, message]);
  useEffect(() => {
    load();
  }, [load]);

  const [exporting, setExporting] = useState(false);
  /** QT5: tệp .xlsx do máy chủ tạo (4 trang: tổng quan, theo ngày, theo bác sĩ, theo dịch vụ). */
  const exportAll = async () => {
    setExporting(true);
    try {
      const from = range[0].format('YYYY-MM-DD');
      const to = range[1].format('YYYY-MM-DD');
      const r = await api.get('/admin/reports/export', { params: { from, to }, responseType: 'blob' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(r.data);
      a.download = `bao-cao_${from}_${to}.xlsx`;
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      message.error(await blobErrorMessage(e));
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Báo cáo thống kê"
        extra={
          <>
            <DatePicker.RangePicker value={range} onChange={(v) => v && v[0] && v[1] && setRange([v[0], v[1]])} format={DATE_FORMATS} allowClear={false} disabledDate={(d) => d.isAfter(dayjs())} />
            <Button icon={<DownloadOutlined />} onClick={exportAll} loading={exporting}>Xuất Excel</Button>
          </>
        }
      />
      <Row gutter={[16, 16]} style={{ marginBottom: 16 }}>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Doanh thu" value={s?.totals.revenue ?? 0} formatter={(v) => money(Number(v))} loading={loading && !s} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Lượt khám" value={s?.totals.visits ?? 0} loading={loading && !s} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Bệnh nhân đến khám" value={s?.totals.uniquePatients ?? 0} loading={loading && !s} /></Card></Col>
        <Col xs={12} md={6}><Card size="small"><Statistic title="Hồ sơ / bác sĩ" value={s ? `${s.totals.patients} / ${s.totals.doctors}` : '—'} loading={loading && !s} /></Card></Col>
      </Row>
      <Card
        size="small"
        title="Theo ngày"
        extra={<Segmented size="small" value={view} onChange={(v) => setView(v as any)} options={[{ value: 'chart', label: 'Biểu đồ' }, { value: 'table', label: 'Bảng' }]} />}
        style={{ marginBottom: 16 }}
      >
        {s &&
          (view === 'chart' ? (
            <Row gutter={24}>
              <Col xs={24} lg={12}>
                <div className="muted" style={{ marginBottom: 4 }}>Doanh thu đã thu (đ)</div>
                <ColumnChart data={s.byDay.map((d: any) => ({ label: dayjs(d.date).format('DD/MM'), tip: fmtDate(d.date), value: d.revenue }))} format={money} />
              </Col>
              <Col xs={24} lg={12}>
                <div className="muted" style={{ marginBottom: 4 }}>Số lượt khám</div>
                <ColumnChart data={s.byDay.map((d: any) => ({ label: dayjs(d.date).format('DD/MM'), tip: fmtDate(d.date), value: d.visits }))} format={(n) => `${n} lượt`} integer />
              </Col>
            </Row>
          ) : (
            <Table
              size="small"
              rowKey="date"
              pagination={false}
              dataSource={s.byDay}
              scroll={{ y: 320 }}
              columns={[
                { title: 'Ngày', dataIndex: 'date', render: fmtDate },
                { title: 'Doanh thu', dataIndex: 'revenue', align: 'right', render: money },
                { title: 'Lượt khám', dataIndex: 'visits', align: 'right' },
              ]}
            />
          ))}
      </Card>
      <Row gutter={[16, 16]}>
        <Col xs={24} lg={10}>
          <Card size="small" title="Doanh thu theo bác sĩ">
            <Table
              size="small"
              rowKey={(r: any) => String(r.id ?? r.name)}
              pagination={false}
              loading={loading && !s}
              dataSource={s?.byDoctor}
              columns={[
                { title: 'Bác sĩ', dataIndex: 'name' },
                { title: 'Doanh thu', dataIndex: 'revenue', align: 'right', render: money },
              ]}
            />
          </Card>
        </Col>
        <Col xs={24} lg={14}>
          <Card
            size="small"
            title="Theo dịch vụ và thuốc"
            extra={
              <Space>
                <Button size="small" icon={<DownloadOutlined />} onClick={() => s && downloadCsv(`dich-vu_${s.range.from}_${s.range.to}.csv`, ['Khoản', 'Loại', 'Số lượng', 'Doanh thu (đ)'], s.byService.map((x: any) => [x.name, KIND[x.kind], x.quantity, x.revenue]))}>
                  CSV
                </Button>
              </Space>
            }
          >
            <Table
              size="small"
              rowKey={(r: any) => r.kind + r.name}
              pagination={{ pageSize: 8 }}
              loading={loading && !s}
              dataSource={s?.byService}
              columns={[
                { title: 'Khoản', dataIndex: 'name' },
                { title: 'Loại', dataIndex: 'kind', render: (k) => KIND[k] },
                { title: 'SL', dataIndex: 'quantity', align: 'right' },
                { title: 'Doanh thu', dataIndex: 'revenue', align: 'right', render: money },
              ]}
            />
          </Card>
        </Col>
      </Row>
    </>
  );
}
