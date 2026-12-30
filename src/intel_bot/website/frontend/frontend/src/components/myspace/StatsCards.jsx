import { useTranslation } from 'react-i18next';
import { Bell, Car, ClipboardList, Handshake, Search, Zap } from 'lucide-react';
import { Link } from 'react-router-dom';

/** Stats cards fed by `GET /me/stats`. */
export default function StatsCards({ stats }) {
  const { t } = useTranslation();
  const items = [
    { key: 'cars', icon: Car, label: 'stats.cars' },
    { key: 'demands', icon: ClipboardList, label: 'stats.demands' },
    { key: 'proposals', icon: Handshake, label: 'stats.proposals' },
    { key: 'wanted', icon: Search, label: 'stats.wanted' },
    { key: 'unread', icon: Bell, label: 'stats.unread' },
    { key: 'posts', icon: ClipboardList, label: 'stats.posts' },
    { key: 'opportunities', icon: Zap, label: 'stats.opportunities', to: '/?badge=opportunity' },
    { key: 'flash', icon: Zap, label: 'stats.flash', to: '/?badge=flash' },
  ];
  return (
    <div className="lux-stats-bar kars-stats">
      {items.map(({ key, icon: Icon, label, to }) => to ? (
        <Link key={key} to={to} className="kars-stat kars-stat--link">
          <Icon size={20} aria-hidden="true" />
          <div>
            <div className="kars-stat-value">{stats ? stats[key] ?? 0 : '—'}</div>
            <div className="kars-stat-label">{t(label)}</div>
          </div>
        </Link>
      ) : (
        <div key={key} className="kars-stat">
          <Icon size={20} aria-hidden="true" />
          <div>
            <div className="kars-stat-value">{stats ? stats[key] ?? 0 : '—'}</div>
            <div className="kars-stat-label">{t(label)}</div>
          </div>
        </div>
      ))}
    </div>
  );
}
