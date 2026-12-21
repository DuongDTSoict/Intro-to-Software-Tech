import { Col, DatePicker, Form, FormInstance, Input, Row, Select } from 'antd';
import dayjs from 'dayjs';

/** Chuyển hồ sơ từ API sang giá trị form và ngược lại. */
export const toFormValues = (p: any) => (p ? { ...p, dob: p.dob ? dayjs(p.dob.slice(0, 10)) : null } : {});
export const fromFormValues = (v: any) => ({ ...v, dob: v.dob ? v.dob.format('YYYY-MM-DD') : null, gender: v.gender ?? null });

export default function PatientForm({ form, withRelation, initial }: { form: FormInstance; withRelation?: boolean; initial?: any }) {
  return (
    <Form form={form} layout="vertical" initialValues={toFormValues(initial)} requiredMark="optional">
      <Row gutter={12}>
        <Col xs={24} md={withRelation ? 16 : 24}>
          <Form.Item name="fullName" label="Họ và tên" rules={[{ required: true, message: 'Nhập họ tên' }]}>
            <Input />
          </Form.Item>
        </Col>
        {withRelation && (
          <Col xs={24} md={8}>
            <Form.Item name="relation" label="Quan hệ" rules={[{ required: true, message: 'Nhập quan hệ' }]}>
              <Select options={['Con', 'Bố', 'Mẹ', 'Vợ', 'Chồng', 'Anh/Chị/Em', 'Khác'].map((v) => ({ value: v, label: v }))} />
            </Form.Item>
          </Col>
        )}
        <Col xs={12} md={8}>
          <Form.Item name="dob" label="Ngày sinh">
            <DatePicker format="DD/MM/YYYY" style={{ width: '100%' }} disabledDate={(d) => d.isAfter(dayjs())} />
          </Form.Item>
        </Col>
        <Col xs={12} md={8}>
          <Form.Item name="gender" label="Giới tính">
            <Select allowClear options={[{ value: 'NAM', label: 'Nam' }, { value: 'NU', label: 'Nữ' }, { value: 'KHAC', label: 'Khác' }]} />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="phone" label="Số điện thoại" rules={[{ pattern: /^0\d{9,10}$/, message: 'Số điện thoại không hợp lệ' }]}>
            <Input />
          </Form.Item>
        </Col>
        <Col xs={24} md={8}>
          <Form.Item name="nationalId" label="Số định danh (CCCD)" rules={[{ pattern: /^\d{12}$/, message: 'CCCD gồm 12 chữ số' }]}>
            <Input />
          </Form.Item>
        </Col>
        <Col xs={24} md={16}>
          <Form.Item name="address" label="Nơi cư trú">
            <Input />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item name="medicalHistory" label="Tiền sử bệnh">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Col>
        <Col xs={24} md={12}>
          <Form.Item name="allergies" label="Dị ứng thuốc" extra="Ghi tên thuốc hoặc hoạt chất, cách nhau bởi dấu phẩy">
            <Input.TextArea rows={2} />
          </Form.Item>
        </Col>
      </Row>
    </Form>
  );
}
