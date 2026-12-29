import { Link, useParams } from 'react-router-dom';
import { MessageCircle } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useApi } from '../lib/hooks';
import { postTypeLabel, waLink } from '../lib/format';
import { EmptyState, Spinner } from '../components/Feedback';
import { CarCard } from '../components/CarCard';

/** Matched listings for a post (sale cars for a DEMAND, buyer demands for a PROMOTION). */
export default function PlaceProposals() {
  const { t } = useTranslation();
  const { id } = useParams();
  const { data, loading, error } = useApi(() => api.get(`/platform/posts/${id}/proposals`, { silent: true }).then((r) => r.data), [id]);

  if (loading && !data) return <Spinner full />;
  if (error) {
    return (
      <div className="lux-container kars-page">
        <EmptyState
          title={t(error.response?.status === 404 ? 'place.not_found' : 'common.error_generic')}
          action={<Link to="/place" className="lux-btn lux-btn-primary">{t('place.title')}</Link>}
        />
      </div>
    );
  }
  if (!data) return null;

  const { post, items } = data;

  return (
    <div className="lux-container kars-page">
      <Link to={`/place/${id}`} className="kars-back">{t('common.back')} {post?.title}</Link>
      <header className="detail-header">
        <h1 className="serif kars-title kars-title--page">{t('place.proposals_title', { type: post ? postTypeLabel(post.type).toLowerCase() : '' })}</h1>
        <p className="kars-muted">{t('place.proposals_count', { count: items.length })}</p>
      </header>

      {items.length === 0 ? (
        <EmptyState title={t('place.no_proposals')} description={t('place.no_proposals_hint')} />
      ) : (
        <ul className="lux-grid kars-inventory-grid">
          {items.map((car) => {
            const contact = car.contact_visible ? waLink(car.phone || car.sender_jid) : null;
            return (
              <li key={car.id} className="kars-inventory-item">
                <CarCard car={car} />
                {contact ? (
                  <a href={contact} className="lux-btn lux-btn--sm lux-btn-primary" target="_blank" rel="noopener noreferrer">
                    <MessageCircle size={16} aria-hidden="true" /> {t('car.contact')}
                  </a>
                ) : (
                  <span className="kars-tag kars-tag--muted">{t('car.via_platform')}</span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
