import { useCallback, useEffect, useState } from 'react';
import { App, Button, Card, Col, Descriptions, Form, Input, Modal, Row, Tag } from 'antd';
import { EditOutlined, PlusOutlined } from '@ant-design/icons';
import { errorMessage, get, post, put, session } from '../../api';
import { ageText, fmtDate, genderText } from '../../format';
import PatientForm, { fromFormValues, toFormValues } from '../../components/PatientForm';
import { PageHeader } from '../../components/AppLayout';

/** BN2 Quản lý hồ sơ cá nhân và hồ sơ người thân. */
export default function Profiles() {
  const { message } = App.useApp();
  const [profiles, setProfiles] = useState<any[]>([]);
  const [editing, setEditing] = useState<any>(null); // null: đóng, {}: thêm mới
  const [saving, setSaving] = useState(false);
  const [form] = Form.useForm();
  const [pwOpen, setPwOpen] = useState(false);
  const [pwSaving, setPwSaving] = useState(false);
  const [pwForm] = Form.useForm();
  const load = useCallback(() => {
    get('/me/profiles')
      .then(setProfiles)
      .catch((e) => { message.error(errorMessage(e)); setProfiles([]); });
  }, [message]);
  useEffect(() => {
    load();
  }, [load]);

  const open = (p: any) => {
    setEditing(p);
    form.resetFields();
    form.setFieldsValue(toFormValues(p));
  };
  const save = async () => {
    let v: any;
    try {
      v = fromFormValues(await form.validateFields());
    } catch {
      return;
    }
    setSaving(true);
    try {
      if (editing.id) {
        await put(`/me/profiles/${editing.id}`, v);
        if (!editing.relation) {
          const cur = session.get();
          if (cur) session.set({ ...cur, user: { ...cur.user, name: v.fullName } });
        }
      } else {
        await post('/me/profiles', v);
      }
      message.success('Đã lưu hồ sơ');
      setEditing(null);
      load();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setSaving(false);
    }
  };
  const changePw = async () => {
    let v: any;
    try {
      v = await pwForm.validateFields();
    } catch {
      return;
    }
    setPwSaving(true);
    try {
      const res = await post('/auth/change-password', { oldPassword: v.oldPassword, newPassword: v.newPassword });
      if (res?.accessToken) session.set(res);
      message.success('Đã đổi mật khẩu');
      setPwOpen(false);
      pwForm.resetFields();
    } catch (e) {
      message.error(errorMessage(e));
    } finally {
      setPwSaving(false);
    }
  };

  return (
    <>
      <PageHeader
        title="Hồ sơ"
        extra={
          <>
            <Button onClick={() => setPwOpen(true)}>Đổi mật khẩu</Button>
            <Button type="primary" icon={<PlusOutlined />} onClick={() => open({})}>
              Thêm hồ sơ người thân
            </Button>
          </>
        }
      />
      <Row gutter={[16, 16]}>
        {profiles.map((p) => (
          <Col xs={24} lg={12} key={p.id}>
            <Card
              title={
                <>
                  {p.fullName} <Tag>{p.relation ?? 'Chính chủ'}</Tag>
                </>
              }
              extra={<Button type="text" icon={<EditOutlined />} onClick={() => open(p)}>Sửa</Button>}
            >
              <Descriptions column={1} size="small">
                <Descriptions.Item label="Mã hồ sơ">{p.code}</Descriptions.Item>
                <Descriptions.Item label="Ngày sinh">{fmtDate(p.dob)} {p.dob && `(${ageText(p.dob)})`}</Descriptions.Item>
                <Descriptions.Item label="Giới tính">{genderText(p.gender) || '—'}</Descriptions.Item>
                <Descriptions.Item label="Điện thoại">{p.phone || '—'}</Descriptions.Item>
                <Descriptions.Item label="Nơi cư trú">{p.address || '—'}</Descriptions.Item>
                <Descriptions.Item label="Tiền sử">{p.medicalHistory || '—'}</Descriptions.Item>
                <Descriptions.Item label="Dị ứng">{p.allergies ? <Tag color="red">{p.allergies}</Tag> : '—'}</Descriptions.Item>
              </Descriptions>
            </Card>
          </Col>
        ))}
      </Row>
      <Modal open={!!editing} title={editing?.id ? 'Sửa hồ sơ' : 'Thêm hồ sơ người thân'} onOk={save} confirmLoading={saving} onCancel={() => setEditing(null)} okText="Lưu" width={720} destroyOnHidden>
        <PatientForm form={form} withRelation={!editing?.id || !!editing?.relation} initial={editing} />
      </Modal>
      <Modal open={pwOpen} title="Đổi mật khẩu" onOk={changePw} confirmLoading={pwSaving} onCancel={() => { setPwOpen(false); pwForm.resetFields(); }} okText="Đổi" destroyOnHidden>
        <Form form={pwForm} layout="vertical">
          <Form.Item name="oldPassword" label="Mật khẩu hiện tại" rules={[{ required: true, message: 'Nhập mật khẩu hiện tại' }]}>
            <Input.Password autoComplete="current-password" />
          </Form.Item>
          <Form.Item name="newPassword" label="Mật khẩu mới" rules={[{ required: true, min: 6, message: 'Tối thiểu 6 ký tự' }]}>
            <Input.Password autoComplete="new-password" />
          </Form.Item>
          <Form.Item
            name="confirmPassword"
            label="Xác nhận mật khẩu mới"
            dependencies={['newPassword']}
            rules={[
              { required: true, message: 'Nhập lại mật khẩu mới' },
              ({ getFieldValue }) => ({
                validator(_, val) {
                  if (!val || getFieldValue('newPassword') === val) return Promise.resolve();
                  return Promise.reject(new Error('Mật khẩu xác nhận không khớp'));
                },
              }),
            ]}
          >
            <Input.Password autoComplete="new-password" />
          </Form.Item>
        </Form>
      </Modal>
    </>
  );
}
