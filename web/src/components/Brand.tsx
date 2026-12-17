import { Link } from 'react-router-dom';
import { CLINIC_LOGO, CLINIC_SHORT, CLINIC_TAGLINE } from '../clinic';

/** Logo và tên phòng khám; bấm vào để về trang giới thiệu. */
export default function Brand({ dark = true, size = 36, onClick }: { dark?: boolean; size?: number; onClick?: () => void }) {
  return (
    <Link to="/gioi-thieu" className={`brand ${dark ? '' : 'brand-light'}`} onClick={onClick} title="Về trang giới thiệu">
      <img src={CLINIC_LOGO} alt="" width={size} height={size} className="brand-logo" />
      <span className="brand-text">
        <span className="brand-tag">{CLINIC_TAGLINE}</span>
        <span className="brand-name">{CLINIC_SHORT}</span>
      </span>
    </Link>
  );
}
