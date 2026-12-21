import { useEffect, useState } from 'react';
import { Table, Tabs } from 'antd';
import { get } from '../../api';
import { money } from '../../format';
import { SERVICE_TYPE } from '../../labels';
import { PageHeader } from '../../components/AppLayout';

export default function PriceList() {
  const [services, setServices] = useState<any[]>();
  const [meds, setMeds] = useState<any[]>();
  useEffect(() => {
    get('/catalog/services').then(setServices).catch(() => setServices([]));
    get('/catalog/medicines').then(setMeds).catch(() => setMeds([]));
  }, []);
  return (
    <>
      <PageHeader title="Bảng giá" />
      <Tabs
        items={[
          {
            key: 's',
            label: 'Dịch vụ',
            children: (
              <Table
                rowKey="id"
                loading={!services}
                dataSource={services}
                pagination={false}
                columns={[
                  { title: 'Dịch vụ', dataIndex: 'name' },
                  { title: 'Loại', dataIndex: 'type', render: (t) => SERVICE_TYPE[t] },
                  { title: 'Giá', dataIndex: 'price', align: 'right', render: money },
                ]}
              />
            ),
          },
          {
            key: 'm',
            label: 'Thuốc',
            children: (
              <Table
                rowKey="id"
                loading={!meds}
                dataSource={meds}
                pagination={{ pageSize: 20 }}
                columns={[
                  { title: 'Thuốc', render: (_, m) => `${m.name} ${m.strength ?? ''}` },
                  { title: 'Hoạt chất', dataIndex: 'activeIngredient' },
                  { title: 'Đơn vị', dataIndex: 'unit' },
                  { title: 'Giá', dataIndex: 'price', align: 'right', render: money },
                ]}
              />
            ),
          },
        ]}
      />
    </>
  );
}
