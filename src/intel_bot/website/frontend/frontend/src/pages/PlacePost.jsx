import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowRight, Check, Link2Off, MapPin, Phone } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, notifyRefresh } from '../lib/api';
import { useApi, useAsync, useRefreshListener } from '../lib/hooks';
import { formatDate, postTypeLabel, tierLabel } from '../lib/format';
import { EmptyState, Spinner } from '../components/Feedback';
import { PostCriteria } from '../components/place/PostCard';
import InterestForm from '../components/place/InterestForm';
import ConfirmModal from '../components/ConfirmModal';

/** Platform post detail: info, interests (mine) or answer form, close (mine). */
export default function PlacePost() {
  const { t } = useTranslation();
  const { id } = useParams();
  const [confirmClose, setConfirmClose] = useState(false);
  const { run, pending } = useAsync();
  const { data: post, loading, error, reload } = useApi(() => api.get(`/platform/posts/${id}`, { silent: true }).then((r) => r.data), [id]);
  useRefreshListener(['place'], reload);

  if (loading && !post) return <Spinner full />;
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
  if (!post) return null;

  const mine = Boolean(post.is_mine);
  const active = post.status === 'ACTIVE';
  const interests = post.interests || [];

  const accept = async (interest) => {
    const { ok } = await run(() => api.post(`/platform/posts/${post.id}/interests/${interest.id}/accept`));
    if (ok) {
      toast.success(t('place.accepted'));
      reload();
      notifyRefresh('place');
    }
  };

  const close = async () => {
    const { ok } = await run(() => api.post(`/platform/posts/${post.id}/close`));
    if (ok) {
      toast.success(t('place.closed_toast'));
      setConfirmClose(false);
      reload();
      notifyRefresh('place');
    }
  };

  return (
    <div className="lux-container kars-page">
      <Link to="/place" className="kars-back">{t('place.title')}</Link>

      <div className="kars-post-detail">
        <section className="lux-card kars-section" aria-labelledby="post-title">
          <div className="kars-badges">
            <span className={`kars-tag ${post.type === 'DEMAND' ? 'kars-tag--demand' : 'kars-tag--promo'}`}>{postTypeLabel(post.type)}</span>
            {!active && <span className="kars-tag kars-tag--muted">{t('place.closed')}</span>}
          </div>
          <h1 id="post-title" className="serif kars-title kars-title--page">{post.title}</h1>
          <p className="kars-muted">
            {mine ? t('place.you') : (post.author_name || t('place.anonymous'))}
            {post.author_tier ? ` · ${tierLabel(post.author_tier)}` : ''}
            {' · '}
            <time dateTime={post.created_at}>{formatDate(post.created_at)}</time>
            {post.expires_at && active ? ` · ${t('place.expires', { date: formatDate(post.expires_at, { dateStyle: 'medium' }) })}` : ''}
          </p>
          {post.description && <p className="kars-post-desc">{post.description}</p>}
          <PostCriteria post={post} />

          <div className="kars-row kars-actions">
            <Link to={`/place/${post.id}/proposals`} className="lux-btn lux-btn-primary">
              {t('place.see_proposals', { count: post.matches_count ?? 0 })} <ArrowRight size={16} aria-hidden="true" />
            </Link>
            {mine && active && (
              <button type="button" className="lux-btn lux-btn--danger" onClick={() => setConfirmClose(true)}>
                <Link2Off size={18} aria-hidden="true" /> {t('place.close')}
              </button>
            )}
          </div>
        </section>

        {mine ? (
          <section className="lux-card kars-section" aria-labelledby="interests-title">
            <h2 id="interests-title" className="chars-title">{t('place.interests_title', { count: interests.length })}</h2>
            {interests.length === 0 && <p className="kars-muted">{t('place.no_interests')}</p>}
            <ul className="kars-interest-list">
              {interests.map((it) => (
                <li key={it.id} className="kars-interest">
                  <div className="kars-row kars-row--between">
                    <span className={`kars-tag ${it.status === 'ACCEPTED' ? 'kars-tag--ok' : 'kars-tag--muted'}`}>
                      {t(`place.interest_status.${it.status}`)}
                    </span>
                    <time dateTime={it.created_at} className="kars-muted">{formatDate(it.created_at)}</time>
                  </div>
                  <p>{it.message}</p>
                  {it.car_id && <Link to={`/car/${it.car_id}`} className="kars-link-btn"><MapPin size={14} aria-hidden="true" /> {t('place.proposed_car')}</Link>}
                  {it.status === 'ACCEPTED' && it.phone ? (
                    <p className="kars-ok"><Phone size={16} aria-hidden="true" /> <a href={`https://wa.me/${String(it.phone).replace(/\D/g, '')}`} target="_blank" rel="noopener noreferrer">+{String(it.phone).replace(/\D/g, '')}</a></p>
                  ) : (
                    <p className="kars-hint">{t('place.phone_hidden')}</p>
                  )}
                  {it.status !== 'ACCEPTED' && (
                    <button type="button" className="lux-btn lux-btn--sm lux-btn-primary" onClick={() => accept(it)} disabled={pending}>
                      <Check size={16} aria-hidden="true" /> {t('place.accept')}
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ) : (
          active ? <InterestForm post={post} /> : <p className="kars-muted">{t('place.closed_info')}</p>
        )}
      </div>

      <ConfirmModal
        open={confirmClose}
        onClose={() => setConfirmClose(false)}
        onConfirm={close}
        pending={pending}
        danger
        title={t('place.close')}
        message={t('place.close_confirm')}
        confirmLabel={t('place.close')}
      />
    </div>
  );
}
