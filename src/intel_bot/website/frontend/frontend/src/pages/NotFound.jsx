import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

export default function NotFound() {
  const { t } = useTranslation();
  return (
    <div className="lux-container kars-page kars-page--center">
      <p className="kars-404">404</p>
      <h1 className="serif kars-title kars-title--page">{t('notfound.title')}</h1>
      <p className="kars-muted">{t('notfound.desc')}</p>
      <Link to="/" className="lux-btn lux-btn-primary">{t('common.back_home')}</Link>
    </div>
  );
}
