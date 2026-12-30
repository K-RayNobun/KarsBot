import { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { Activity, LogOut, Send } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useApi, useRefreshListener } from '../lib/hooks';
import { useAuth } from '../lib/auth.jsx';
import StatsCards from '../components/myspace/StatsCards';
import WhatsAppCard from '../components/myspace/WhatsAppCard';
import InventoriesSection from '../components/myspace/InventoriesSection';
import AlertsSection from '../components/myspace/AlertsSection';
import ManualListingForm from '../components/myspace/ManualListingForm';
import ProfileForm from '../components/myspace/ProfileForm';
import SubscriptionCard from '../components/SubscriptionCard';

const TABS = [
  { key: 'overview', label: 'myspace.tab.overview' },
  { key: 'inventory', label: 'myspace.tab.inventory' },
  { key: 'listing', label: 'myspace.tab.listing' },
  { key: 'profile', label: 'myspace.tab.profile' },
];
const VISITOR_TABS = ['overview', 'profile'];

export default function MySpace() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user, signOut, refreshUser } = useAuth();
  const { colorMode, setColorMode, uiMode, setUiMode } = useOutletContext();
  const [tab, setTab] = useState('overview');
  const isVisitor = Boolean(user?.isVisitor);
  const tabs = TABS.filter((x) => !isVisitor || VISITOR_TABS.includes(x.key));
  const active = tabs.some((x) => x.key === tab) ? tab : 'overview';

  const stats = useApi(() => api.get('/me/stats', { silent: true }).then((r) => r.data), []);
  useRefreshListener(['ads', 'alerts', 'notifications', 'place', 'inventories', 'hub'], stats.reload);

  useEffect(() => {
    refreshUser();
  }, [refreshUser]);

  const logout = () => {
    signOut();
    navigate('/onboarding');
  };

  return (
    <div className="lux-container kars-page">
      <header className="kars-page-head">
        <div>
          <h1 className="serif kars-title kars-title--page">{t('myspace.title')}</h1>
          <p className="kars-muted">{t('myspace.subtitle', { name: user?.full_name || user?.identifier || '' })}</p>
        </div>
        <button type="button" className="lux-btn" onClick={logout}>
          <LogOut size={16} aria-hidden="true" /> {t('nav.logout')}
        </button>
      </header>

      {isVisitor && (
        <div className="kars-banner" role="status">
          <p>{t('myspace.visitor_banner')}</p>
        </div>
      )}

      <div className="kars-tabs" role="tablist" aria-label={t('myspace.tabs')}>
        {tabs.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={active === x.key} className={`kars-tab ${active === x.key ? 'active' : ''}`} onClick={() => setTab(x.key)}>
            {t(x.label)}
          </button>
        ))}
      </div>

      {active === 'overview' && (
        <div className="kars-stack-page">
          <StatsCards stats={stats.data} />
          {!isVisitor && <SubscriptionCard />}
          {!isVisitor && (
            <div className="kars-row kars-actions kars-myspace-cta">
              <Link to="/publier" className="lux-btn lux-btn-primary"><Send size={18} aria-hidden="true" /> {t('publish.title')}</Link>
              <Link to="/hub" className="lux-btn"><Activity size={18} aria-hidden="true" /> {t('nav.hub')}</Link>
            </div>
          )}
          <WhatsAppCard />
          <AlertsSection />
        </div>
      )}
      {active === 'inventory' && <InventoriesSection />}
      {active === 'listing' && <ManualListingForm />}
      {active === 'profile' && (
        <div className="kars-stack-page">
          <ProfileForm colorMode={colorMode} setColorMode={setColorMode} uiMode={uiMode} setUiMode={setUiMode} />
          {isVisitor && (
            <div className="lux-card kars-section">
              <p>{t('myspace.visitor_upgrade')}</p>
              <button type="button" className="lux-btn lux-btn-primary" onClick={() => { signOut(); navigate('/onboarding/signup'); }}>
                {t('welcome.create_account')}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
