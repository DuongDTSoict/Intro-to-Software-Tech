import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Button, Collapse, Drawer, Grid, Skeleton } from 'antd';
import {
  ArrowRightOutlined,
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  CustomerServiceOutlined,
  DollarOutlined,
  EnvironmentOutlined,
  ExperimentOutlined,
  MailOutlined,
  MenuOutlined,
  PhoneOutlined,
  SafetyCertificateOutlined,
  ScheduleOutlined,
  SearchOutlined,
  TeamOutlined,
} from '@ant-design/icons';
import { get } from '../api';
import { homeFor, useAuth } from '../auth';
import { money } from '../format';
import Brand from '../components/Brand';
import {
  CLINIC_ADDRESS,
  CLINIC_CARE_PHONE,
  CLINIC_EMAIL,
  CLINIC_HOTLINE,
  CLINIC_HOURS,
  CLINIC_LOGO,
  CLINIC_NAME,
  CLINIC_PHONE,
} from '../clinic';
import './intro.css';

type Info = {
  doctors: { id: number; fullName: string; title: string | null; doctorType: string; specialty: { name: string; description: string | null } | null }[];
  specialties: { id: number; name: string; description: string | null; isClinical: boolean }[];
  services: { id: number; name: string; type: string; price: number }[];
};

const NAV = [
  ['gioi-thieu', 'Giới thiệu'],
  ['doi-ngu', 'Đội ngũ bác sĩ'],
  ['benh-thuong-gap', 'Bệnh thường gặp'],
  ['phong-ngua', 'Phòng ngừa'],
  ['bang-gia', 'Bảng giá'],
  ['lien-he', 'Liên hệ'],
] as const;

const DISEASES = [
  {
    name: 'Viêm mũi xoang',
    icon: '👃',
    signs: 'Ngạt mũi, chảy mũi đặc vàng xanh, đau nhức vùng má, trán, giảm ngửi, dịch chảy xuống họng.',
    when: 'Triệu chứng kéo dài trên 10 ngày, sốt cao, sưng nề quanh mắt.',
  },
  {
    name: 'Viêm mũi dị ứng',
    icon: '🤧',
    signs: 'Hắt hơi thành tràng, chảy mũi trong, ngứa mũi, ngứa mắt, nặng hơn khi trời lạnh hoặc gặp bụi.',
    when: 'Ảnh hưởng giấc ngủ, học tập, hoặc kèm khò khè, khó thở.',
  },
  {
    name: 'Viêm họng, viêm amidan',
    icon: '🗣️',
    signs: 'Đau rát họng, nuốt đau, sốt, amidan sưng đỏ có mủ, hơi thở hôi khi viêm mạn tính.',
    when: 'Sốt cao trên 39 độ, khó nuốt nước bọt, sưng một bên cổ, viêm tái phát trên 5 lần/năm.',
  },
  {
    name: 'Viêm tai giữa',
    icon: '👂',
    signs: 'Đau tai, nghe kém, cảm giác đầy tai, sốt; trẻ nhỏ hay quấy khóc, kéo tai, bỏ bú.',
    when: 'Chảy dịch hoặc mủ tai, đau tai dữ dội, sưng đau sau tai.',
  },
  {
    name: 'Ù tai, nghe kém',
    icon: '🎧',
    signs: 'Tiếng ve kêu, tiếng xì trong tai, nghe không rõ khi trò chuyện, phải bật tivi to.',
    when: 'Nghe kém đột ngột một bên, ù tai kèm chóng mặt, buồn nôn.',
  },
  {
    name: 'Trào ngược họng thanh quản',
    icon: '🔥',
    signs: 'Nóng rát họng, ho khan, hay đằng hắng, cảm giác vướng họng, khàn tiếng buổi sáng.',
    when: 'Triệu chứng kéo dài trên 3 tuần, nuốt nghẹn, sụt cân.',
  },
  {
    name: 'Quá phát VA ở trẻ em',
    icon: '🧒',
    signs: 'Trẻ ngủ ngáy, thở bằng miệng, ngạt mũi kéo dài, hay viêm tai giữa tái phát.',
    when: 'Trẻ ngưng thở khi ngủ, chậm lớn, viêm tai giữa ứ dịch.',
  },
  {
    name: 'Khàn tiếng, hạt xơ dây thanh',
    icon: '🎤',
    signs: 'Giọng khàn, nói nhanh mệt, mất tiếng; thường gặp ở giáo viên, ca sĩ, người nói nhiều.',
    when: 'Khàn tiếng kéo dài trên 2 tuần, đặc biệt ở người hút thuốc lá.',
  },
];

const PREVENT = [
  ['Vệ sinh mũi họng đúng cách', 'Rửa mũi bằng nước muối sinh lý, súc họng nước muối ấm hằng ngày, nhất là khi trời hanh khô hoặc ô nhiễm.'],
  ['Giữ ấm khi thời tiết thay đổi', 'Giữ ấm cổ, mũi khi trời lạnh; hạn chế nước đá, đồ quá lạnh; không để điều hòa quá thấp.'],
  ['Tránh tác nhân gây dị ứng', 'Đeo khẩu trang khi ra đường, giặt chăn ga thường xuyên, tránh khói thuốc, lông thú, bụi nhà.'],
  ['Bảo vệ thính lực', 'Không ngoáy tai bằng vật cứng, giữ khô tai sau khi bơi, hạn chế nghe tai nghe âm lượng lớn kéo dài.'],
  ['Giữ gìn giọng nói', 'Uống đủ nước, không la hét, không nói thì thầm khi khàn tiếng, nghỉ giọng sau khi nói nhiều.'],
  ['Khám định kỳ', 'Khám tai mũi họng 6 tháng/lần với trẻ nhỏ và người có bệnh mạn tính; không tự ý dùng kháng sinh.'],
];

const TREATMENTS = [
  ['Nội soi tai mũi họng', 'Hệ thống nội soi ống cứng và ống mềm, quan sát rõ tổn thương, lưu hình ảnh cho bệnh nhân.'],
  ['Thăm dò thính lực', 'Đo thính lực đơn âm, đo nhĩ lượng giúp phát hiện sớm nghe kém và viêm tai ứ dịch.'],
  ['Điều trị nội khoa', 'Phác đồ theo hướng dẫn của Bộ Y tế, kê đơn hợp lý, hạn chế kháng sinh không cần thiết.'],
  ['Thủ thuật tại phòng khám', 'Lấy ráy tai, lấy dị vật, hút rửa xoang, chích rạch áp xe, đốt cầm máu mũi.'],
  ['Tư vấn phẫu thuật', 'Đánh giá, tư vấn cắt amidan, nạo VA, chỉnh hình vách ngăn, phẫu thuật nội soi xoang.'],
];

const STEPS = [
  ['Đặt lịch', 'Đặt lịch trực tuyến hoặc gọi hotline, chọn bác sĩ và khung giờ phù hợp.'],
  ['Tiếp nhận', 'Lễ tân xác nhận hồ sơ, xếp số thứ tự; theo dõi lượt chờ ngay trên điện thoại.'],
  ['Khám và cận lâm sàng', 'Bác sĩ thăm khám, chỉ định nội soi hoặc xét nghiệm khi cần, trả kết quả nhanh.'],
  ['Thanh toán, nhận thuốc', 'Thanh toán tiền mặt hoặc VNPAY, nhận thuốc tại quầy và lịch tái khám qua email.'],
];

const TYPE_LABEL: Record<string, string> = { EXAM: 'Khám bệnh', LAB: 'Xét nghiệm, thăm dò chức năng', IMAGING: 'Nội soi, chẩn đoán hình ảnh' };

const initials = (name: string) =>
  name
    .split(' ')
    .slice(-2)
    .map((w) => w[0])
    .join('');

export default function Intro() {
  const { user, logout } = useAuth();
  const nav = useNavigate();
  const mobile = !Grid.useBreakpoint().md;
  const [info, setInfo] = useState<Info>();
  const [menu, setMenu] = useState(false);
  const [imgErr, setImgErr] = useState<Record<number, boolean>>({});

  useEffect(() => {
    get('/catalog/public').then(setInfo).catch(() => setInfo({ doctors: [], specialties: [], services: [] }));
  }, []);

  const go = (id: string) => {
    setMenu(false);
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };
  const patientGo = (path: string) => nav(user?.role === 'PATIENT' ? path : user ? homeFor(user) : '/dang-nhap');

  const exam = info?.doctors.filter((d) => d.doctorType === 'EXAM') ?? [];
  const lab = info?.doctors.filter((d) => d.doctorType !== 'EXAM') ?? [];
  const groups = ['EXAM', 'LAB', 'IMAGING'].map((t) => [t, info?.services.filter((s) => s.type === t) ?? []] as const).filter(([, l]) => l.length);

  // Mở web là chưa đăng nhập (phiên chỉ sống trong tab), nên góc phải là Đăng nhập / Đăng ký.
  // Chỉ khi đã đăng nhập trong tab này rồi quay lại trang giới thiệu mới hiện nút về trang làm việc.
  const authButtons = user ? (
    <>
      <Button onClick={() => logout()}>Đăng xuất</Button>
      <Button type="primary" onClick={() => nav(homeFor(user))} title={user.name}>
        Vào trang của tôi <ArrowRightOutlined />
      </Button>
    </>
  ) : (
    <>
      <Button onClick={() => nav('/dang-nhap')}>Đăng nhập</Button>
      <Button type="primary" onClick={() => nav('/dang-ky')}>
        Đăng ký
      </Button>
    </>
  );

  return (
    <div className="intro">
      {/* Thanh điều hướng */}
      <header className="intro-nav">
        <div className="intro-container intro-nav-inner">
          <Brand dark={false} size={44} />
          {mobile ? (
            <Button icon={<MenuOutlined />} onClick={() => setMenu(true)} aria-label="Mở menu" />
          ) : (
            <>
              <nav className="intro-links">
                {NAV.map(([id, label]) => (
                  <a key={id} onClick={() => go(id)}>
                    {label}
                  </a>
                ))}
              </nav>
              <div className="intro-auth">{authButtons}</div>
            </>
          )}
        </div>
      </header>
      <Drawer open={menu} onClose={() => setMenu(false)} width={280} title={CLINIC_NAME}>
        <div className="intro-drawer">
          {NAV.map(([id, label]) => (
            <a key={id} onClick={() => go(id)}>
              {label}
            </a>
          ))}
          <div className="intro-auth intro-auth-col">{authButtons}</div>
        </div>
      </Drawer>

      {/* Ảnh bìa */}
      <section className="intro-hero">
        <div className="intro-container intro-hero-inner">
          <div className="intro-hero-text">
            <span className="intro-pill">
              <SafetyCertificateOutlined /> Chuyên khoa Tai Mũi Họng
            </span>
            <h1>
              Sức khỏe của bạn
              <br />
              là <span>trọng trách</span>
              <br />
              của chúng tôi
            </h1>
            <div className="intro-hero-cta">
              <Button type="primary" size="large" icon={<CalendarOutlined />} onClick={() => patientGo('/benh-nhan/dat-lich')}>
                ĐẶT LỊCH NGAY
              </Button>
              <Button size="large" icon={<PhoneOutlined />} href={`tel:${CLINIC_HOTLINE.replace(/\s/g, '')}`}>
                Hotline {CLINIC_HOTLINE}
              </Button>
            </div>
            <div className="intro-hero-meta">
              <span>
                <ClockCircleOutlined /> {CLINIC_HOURS}
              </span>
              <span>
                <EnvironmentOutlined /> {CLINIC_ADDRESS}
              </span>
            </div>
          </div>
          <div className="intro-hero-art" aria-hidden>
            <div className="intro-hero-ring" />
            <img src={CLINIC_LOGO} alt="" />
          </div>
        </div>

        {/* Thẻ truy cập nhanh */}
        <div className="intro-container intro-quick">
          <div className="intro-glass">
            <div className="intro-quick-icon">
              <ScheduleOutlined />
            </div>
            <h3>Đặt lịch khám</h3>
            <p>Chọn bác sĩ, ngày và khung giờ 15 phút phù hợp, nhận xác nhận qua email.</p>
            <Button type="primary" onClick={() => patientGo('/benh-nhan/dat-lich')}>
              ĐẶT LỊCH
            </Button>
          </div>
          <div className="intro-glass">
            <div className="intro-quick-icon">
              <SearchOutlined />
            </div>
            <h3>Xem lịch khám</h3>
            <p>Kiểm tra lịch hẹn, số thứ tự đang chờ và kết quả khám của bạn.</p>
            <Button type="primary" onClick={() => patientGo('/benh-nhan/lich-hen')}>
              XEM NGAY
            </Button>
          </div>
          <div className="intro-glass">
            <div className="intro-quick-icon">
              <DollarOutlined />
            </div>
            <h3>Giá thành dịch vụ</h3>
            <p>Xem chi tiết giá khám, nội soi và xét nghiệm, niêm yết công khai.</p>
            <Button type="primary" onClick={() => go('bang-gia')}>
              XEM GIÁ
            </Button>
          </div>
        </div>
        {!user && (
          <div className="intro-account">
            Chưa có tài khoản? <Link to="/dang-ky">Đăng ký ngay</Link>
            <br />
            Đã có tài khoản? <Link to="/dang-nhap">Đăng nhập ngay</Link>
          </div>
        )}
      </section>

      {/* Về chúng tôi */}
      <section id="gioi-thieu" className="intro-section">
        <div className="intro-container intro-about">
          <div>
            <h2 className="intro-h2">Về chúng tôi</h2>
            <p className="intro-lead">
              {CLINIC_NAME} là phòng khám chuyên khoa Tai Mũi Họng tại Hà Nội, tập trung vào chẩn đoán chính xác bằng nội soi và thăm dò chức năng, điều trị theo
              phác đồ của Bộ Y tế, hạn chế lạm dụng kháng sinh.
            </p>
            <ul className="intro-checks">
              {[
                'Nội soi tai mũi họng, lưu hình ảnh và kết quả trên hồ sơ điện tử',
                'Khu khám riêng cho trẻ em, bác sĩ Tai Mũi Họng nhi giàu kinh nghiệm',
                'Đặt lịch trực tuyến, theo dõi số thứ tự, hạn chế thời gian chờ',
                'Thanh toán minh bạch, giá niêm yết công khai, hỗ trợ VNPAY',
              ].map((t) => (
                <li key={t}>
                  <CheckCircleFilled /> {t}
                </li>
              ))}
            </ul>
          </div>
          <div className="intro-stats">
            <div>
              <b>{info ? exam.length + lab.length : '—'}</b>
              <span>bác sĩ chuyên khoa</span>
            </div>
            <div>
              <b>{info ? info.specialties.filter((s) => s.isClinical).length : '—'}</b>
              <span>chuyên khoa sâu</span>
            </div>
            <div>
              <b>6</b>
              <span>ngày làm việc mỗi tuần</span>
            </div>
            <div>
              <b>15'</b>
              <span>mỗi khung giờ hẹn</span>
            </div>
          </div>
        </div>
        {info && (
          <div className="intro-container intro-specs">
            {info.specialties.map((s) => (
              <div key={s.id} className="intro-spec">
                {s.isClinical ? <TeamOutlined /> : <ExperimentOutlined />}
                <div>
                  <b>{s.name}</b>
                  <span>{s.description}</span>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Đội ngũ bác sĩ */}
      <section id="doi-ngu" className="intro-section intro-tint">
        <div className="intro-container">
          <h2 className="intro-h2 center">Đội ngũ y bác sĩ</h2>
          <p className="intro-sub center">Bác sĩ chuyên khoa Tai Mũi Họng, thăm dò chức năng và nội soi trực tiếp thăm khám cho bạn.</p>
          {!info ? (
            <Skeleton active />
          ) : (
            <div className="intro-doctors">
              {[...exam, ...lab].map((d) => (
                <div key={d.id} className="intro-doctor">
                  <div className="intro-avatar">
                    {initials(d.fullName)}
                    {!imgErr[d.id] && (
                      <img src={`/doctors/${d.id}.jpg`} alt={d.fullName} loading="lazy" onError={() => setImgErr((m) => ({ ...m, [d.id]: true }))} />
                    )}
                  </div>
                  <div className="intro-doctor-title">{d.title}</div>
                  <h3>{d.fullName}</h3>
                  <div className="intro-doctor-spec">{d.specialty?.name}</div>
                  <p>{d.specialty?.description}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Bệnh thường gặp */}
      <section id="benh-thuong-gap" className="intro-section">
        <div className="intro-container">
          <h2 className="intro-h2 center">Các bệnh tai mũi họng thường gặp</h2>
          <p className="intro-sub center">Nhận biết sớm dấu hiệu để điều trị kịp thời, tránh biến chứng.</p>
          <div className="intro-diseases">
            {DISEASES.map((d) => (
              <div key={d.name} className="intro-disease">
                <div className="intro-disease-icon">{d.icon}</div>
                <h3>{d.name}</h3>
                <p>
                  <b>Dấu hiệu:</b> {d.signs}
                </p>
                <p className="intro-when">
                  <b>Nên đi khám ngay khi:</b> {d.when}
                </p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Phòng ngừa và biện pháp */}
      <section id="phong-ngua" className="intro-section intro-tint">
        <div className="intro-container intro-two">
          <div>
            <h2 className="intro-h2">Cách phòng ngừa</h2>
            <Collapse
              accordion
              defaultActiveKey={['0']}
              items={PREVENT.map(([t, d], i) => ({ key: String(i), label: <b>{t}</b>, children: <p style={{ margin: 0 }}>{d}</p> }))}
            />
          </div>
          <div>
            <h2 className="intro-h2">Biện pháp chẩn đoán và điều trị</h2>
            <div className="intro-treat">
              {TREATMENTS.map(([t, d], i) => (
                <div key={t}>
                  <span className="intro-num">{i + 1}</span>
                  <div>
                    <b>{t}</b>
                    <p>{d}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* Quy trình */}
      <section className="intro-section">
        <div className="intro-container">
          <h2 className="intro-h2 center">Quy trình khám bệnh</h2>
          <div className="intro-steps">
            {STEPS.map(([t, d], i) => (
              <div key={t} className="intro-step">
                <span>{i + 1}</span>
                <b>{t}</b>
                <p>{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Bảng giá */}
      <section id="bang-gia" className="intro-section intro-tint">
        <div className="intro-container">
          <h2 className="intro-h2 center">Giá thành dịch vụ</h2>
          <p className="intro-sub center">Giá niêm yết đã bao gồm thuế, áp dụng từ năm 2026. Tiền thuốc tính theo đơn của bác sĩ.</p>
          {!info ? (
            <Skeleton active />
          ) : (
            <div className="intro-prices">
              {groups.map(([t, list]) => (
                <div key={t} className="intro-price-card">
                  <h3>{TYPE_LABEL[t]}</h3>
                  {list.map((s) => (
                    <div key={s.id} className="intro-price-row">
                      <span>{s.name}</span>
                      <b>{money(s.price)}</b>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Liên hệ */}
      <section id="lien-he" className="intro-section">
        <div className="intro-container">
          <h2 className="intro-h2 center">Liên hệ</h2>
          <div className="intro-contacts">
            <a className="intro-contact" href={`tel:${CLINIC_HOTLINE.replace(/\s/g, '')}`}>
              <PhoneOutlined />
              <span>Hotline đặt lịch</span>
              <b>{CLINIC_HOTLINE}</b>
            </a>
            <a className="intro-contact" href={`tel:${CLINIC_CARE_PHONE.replace(/\s/g, '')}`}>
              <CustomerServiceOutlined />
              <span>Chăm sóc khách hàng</span>
              <b>{CLINIC_CARE_PHONE}</b>
            </a>
            <a className="intro-contact" href={`tel:${CLINIC_PHONE.replace(/\s/g, '')}`}>
              <PhoneOutlined />
              <span>Tổng đài phòng khám</span>
              <b>{CLINIC_PHONE}</b>
            </a>
            <a className="intro-contact" href={`mailto:${CLINIC_EMAIL}`}>
              <MailOutlined />
              <span>Email</span>
              <b>{CLINIC_EMAIL}</b>
            </a>
          </div>
          <div className="intro-cta">
            <div>
              <h3>Đặt lịch khám tai mũi họng ngay hôm nay</h3>
              <p>
                <EnvironmentOutlined /> {CLINIC_ADDRESS} · <ClockCircleOutlined /> {CLINIC_HOURS}
              </p>
            </div>
            <Button size="large" onClick={() => patientGo('/benh-nhan/dat-lich')}>
              ĐẶT LỊCH NGAY <ArrowRightOutlined />
            </Button>
          </div>
        </div>
      </section>

      <footer className="intro-footer">
        <div className="intro-container intro-footer-inner">
          <Brand size={40} />
          <div>
            <div>{CLINIC_ADDRESS}</div>
            <div>
              Hotline {CLINIC_HOTLINE} · CSKH {CLINIC_CARE_PHONE} · {CLINIC_EMAIL}
            </div>
            <div className="intro-copy">© 2026 {CLINIC_NAME}. Thông tin trên trang chỉ mang tính tham khảo, không thay thế chẩn đoán của bác sĩ.</div>
          </div>
        </div>
      </footer>
    </div>
  );
}
