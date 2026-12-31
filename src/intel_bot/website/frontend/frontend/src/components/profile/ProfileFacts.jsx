import { Link } from 'react-router-dom';
import { ShieldCheck, Sprout, Truck, Users } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { formatDate, initials, tierLabel } from '../../lib/format';

/**
 * The facts of a profile (brief §8.1, §10): WhatsApp verified, declared sales,
 * reach of the hub, estimated volume, dated catalogue. No rating of a person.
 */
export default function ProfileFacts({ profile, me = false }) {
  const { t } = useTranslation();
  if (!profile) return null;
  const catalogue = profile.catalogue || [];
  const CARDS = [
    // A figure in large type, its label under it: never a whole sentence in bold (§13, legibility).
    [<Truck size={18} aria-hidden="true" />, profile.volume_estimated ?? 0 ? `~${profile.volume_estimated ?? 0}` : '—', t('profile.fact_volume', { count: profile.volume_estimated ?? 0 }), t('profile.fact_volume_hint')],
    [<Sprout size={18} aria-hidden="true" />, profile.hub_reach ?? '—', t('profile.fact_reach', { count: profile.hub_reach ?? 0 }), t('profile.fact_reach_hint')],
    [<Users size={18} aria-hidden="true" />, profile.sales_count ?? '—', t('profile.fact_sales', { count: profile.sales_count ?? 0 }), t('profile.fact_sales_hint')],
  ];
  const target = (item) => {
    if (item.kind === 'CAR' || item.kind === 'DEMAND') return `/car/${item.id}`;
    if (item.kind === 'POST') return `/place/${item.id}`;
    return null;
  };
  return (
    <>
      <header className="kars-profile-head">
        <span className="kars-profile-avatar" aria-hidden="true">{initials(profile.display_name)}</span>
        <div>
          <h2 className="kars-profile-name">{profile.display_name || '—'}</h2>
          <div className="kars-profile-chips">
            {profile.wa_verified && <span className="kars-tag kars-tag--ok"><ShieldCheck size={13} aria-hidden="true" /> {t('profile.wa_verified')}</span>}
            <span className="kars-tag kars-tag--muted">{tierLabel(profile.tier)}</span>
            {profile.city && <span className="kars-tag kars-tag--muted">{profile.city}</span>}
            {me && <span className="kars-tag kars-tag--muted">{t('profile.label_me')}</span>}
          </div>
        </div>
      </header>
      <div className="kars-facts">
        {CARDS.map(([icon, label, caption, hint]) => (
          <div key={label} className="kars-fact">
            <span className="kars-muted">{icon}</span>
            <strong>{label}</strong>
            <span className="kars-fact-label">{caption}</span>
            <span>{hint}</span>
          </div>
        ))}
      </div>
      <section aria-labelledby="catalogue-title">
        <h3 id="catalogue-title" className="chars-title">{t('profile.catalogue', { count: catalogue.length })}</h3>
        {catalogue.length === 0 && <p className="kars-muted">{t('profile.catalogue_empty')}</p>}
        <ul className="kars-list kars-catalogue">
          {catalogue.map((item) => {
            const to = target(item);
            const title = <strong>{item.kind === 'DEMAND' && <span className="kars-item-tag kars-tag kars-tag--recherche">{t('profile.kind_demand')}</span>}{item.title}</strong>;
            return (
              <li key={`${item.kind}-${item.id}`} className="kars-item">
                <div>
                  {to ? <Link to={to}>{title}</Link> : title}
                  <p>{item.price_text || ''}{item.is_sold ? ` · ${t('badge.SOLD')}` : ''}{item.closed ? ` · ${t('profile.closed')}` : ''}</p>
                </div>
                <time dateTime={item.created_at}>{formatDate(item.created_at, { dateStyle: 'medium' })}</time>
              </li>
            );
          })}
        </ul>
      </section>
    </>
  );
}
