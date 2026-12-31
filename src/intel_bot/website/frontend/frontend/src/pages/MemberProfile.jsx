import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, UserRound } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, errorMessage } from '../lib/api';
import { useApi } from '../lib/hooks';
import { EmptyState, Spinner } from '../components/Feedback';
import ProfileFacts from '../components/profile/ProfileFacts';

/** The public profile of a démarcheur (brief §8): facts only, never a rating. */
export default function MemberProfile() {
  const { id } = useParams();
  const { t } = useTranslation();
  const profile = useApi(() => api_get(id), [id]);
  if (profile.error) {
    return (
      <div className="lux-container kars-page">
        <Link to="/hub" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.hub')}</Link>
        <EmptyState icon={<UserRound size={32} />} title={t('profile.not_public_title')} description={errorMessage(profile.error, t('profile.not_public'))} action={<Link to="/hub" className="lux-btn lux-btn-primary">{t('nav.hub')}</Link>} />
      </div>
    );
  }
  if (profile.loading && !profile.data) return <Spinner full />;
  return (
    <div className="lux-container kars-page">
      <Link to="/hub" className="kars-back"><ArrowLeft size={16} aria-hidden="true" /> {t('nav.hub')}</Link>
      <section className="lux-card kars-section"><ProfileFacts profile={profile.data} /></section>
    </div>
  );
}

const api_get = (id) => api.get(`/members/${id}`, { silent: true }).then((r) => r.data);
