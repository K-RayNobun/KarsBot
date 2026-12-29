import { useTranslation } from 'react-i18next';
import { Bell, Car, ClipboardList, Handshake, Search } from 'lucide-react';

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
  ];
  return (
    <div className="lux-stats-bar kars-stats">
      {items.map(({ key, icon: Icon, label }) => (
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
