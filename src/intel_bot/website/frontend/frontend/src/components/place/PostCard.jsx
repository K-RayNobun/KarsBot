import { Link } from 'react-router-dom';
import { Handshake, MapPin, MessageSquareText } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { isNew, formatMoney, formatDate, postTypeLabel, tierLabel } from '../../lib/format';

/** Compact criteria line (make, model, years, budget, city). */
export function PostCriteria({ post }) {
  const { t } = useTranslation();
  const items = [];
  if (post.make || post.model) items.push([post.make, post.model].filter(Boolean).join(' '));
  if (post.min_year || post.max_year) items.push(`${post.min_year || ''}–${post.max_year || ''}`);
  if (post.budget_min || post.budget_max) {
    items.push(`${post.budget_min ? formatMoney(post.budget_min) : ''} – ${post.budget_max ? formatMoney(post.budget_max) : ''}`);
  }
  if (post.city) items.push(post.city);
  return (
    <ul className="kars-criteria" aria-label={t('place.criteria')}>
      {items.map((it, i) => (
        <li key={`${it}-${i}`}><MapPin size={12} aria-hidden="true" /> {it}</li>
      ))}
    </ul>
  );
}

export default function PostCard({ post }) {
  const { t } = useTranslation();
  const isDemand = post.type === 'DEMAND';
  return (
    <Link to={`/place/${post.id}`} className="lux-card kars-post" aria-label={`${postTypeLabel(post.type)}: ${post.title}`}>
      <div className="kars-badges">
        <span className={`kars-tag ${isDemand ? 'kars-tag--demand' : 'kars-tag--promo'}`}>{postTypeLabel(post.type)}</span>
        {post.status && post.status !== 'ACTIVE' && <span className="kars-tag kars-tag--muted">{t('place.closed')}</span>}
        {isNew(post.created_at) && <span className="kars-tag kars-tag--new">{t('car.new')}</span>}
      </div>
      <h3 className="kars-post-title">{post.title}</h3>
      {post.description && <p className="kars-muted kars-clamp">{post.description}</p>}
      <PostCriteria post={post} />
      <div className="kars-post-foot">
        <span className="kars-muted">
          {post.is_mine ? t('place.you') : (post.author_name || t('place.anonymous'))}
          {post.author_tier ? ` · ${tierLabel(post.author_tier)}` : ''}
        </span>
        <span className="kars-muted">
          <Handshake size={14} aria-hidden="true" /> {t('place.matches', { count: post.matches_count ?? 0 })}
          {' · '}
          <MessageSquareText size={14} aria-hidden="true" /> {t('place.interests', { count: post.interests_count ?? 0 })}
        </span>
        <time dateTime={post.created_at} className="kars-muted">{formatDate(post.created_at, { dateStyle: 'medium' })}</time>
      </div>
    </Link>
  );
}
