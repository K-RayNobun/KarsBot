import { useEffect, useState } from 'react';
import { Link, useNavigate, useOutletContext } from 'react-router-dom';
import { HandCoins, Info, Languages, LogOut, MessageSquareText, Pencil, Trash2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage, notifyRefresh } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useApi, useAsync, useRefreshListener } from '../lib/hooks';
import { formatDate, tierLabel } from '../lib/format';
import { EmptyState, ErrorState, Spinner } from '../components/Feedback';
import Modal from '../components/Modal';
import ProfileFacts from '../components/profile/ProfileFacts';
import ProfileForm from '../components/myspace/ProfileForm';
import InstallApp from '../components/profile/InstallApp';

const TABS = [
  { key: 'identity', label: 'profile.tab.identity' },
  { key: 'messages', label: 'profile.tab.messages' },
  { key: 'settings', label: 'profile.tab.settings' },
  { key: 'plan', label: 'profile.tab.plan' },
];

function TemplateEditor({ template, allowed, onSaved, onClose }) {
  const { t } = useTranslation();
  const [name, setName] = useState(template?.name || '');
  const [body, setBody] = useState(template?.body || '');
  const { run, pending } = useAsync();
  const save = async (e) => {
    e.preventDefault();
    const payload = { name: name.trim(), body };
    const { ok, error } = await run(() => (template ? api.put(`/message-templates/${template.id}`, payload) : api.post('/message-templates', payload)).then((r) => r.data));
    if (!ok) { toast.error(errorMessage(error)); return; }
    toast.success(t('profile.template_saved'));
    onSaved();
    onClose();
  };
  return (
    <Modal open onClose={onClose} sheet title={t(template ? 'profile.template_edit' : 'profile.template_new')} footer={<button type="button" className="lux-btn" data-autofocus onClick={onClose}>{t('common.close')}</button>}>
      <form className="kars-form" onSubmit={save}>
        <label className="kars-label" htmlFor="tpl-name">{t('profile.template_name')}
          <input id="tpl-name" className="kars-input" value={name} maxLength={40} onChange={(e) => setName(e.target.value)} required />
        </label>
        <label className="kars-label" htmlFor="tpl-body">{t('profile.template_body')}
          <textarea id="tpl-body" className="kars-input" rows={5} maxLength={600} value={body} onChange={(e) => setBody(e.target.value)} required />
        </label>
        <p className="kars-muted kars-hint">{t('profile.template_placeholders')}</p>
        <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || name.trim().length < 2 || body.trim().length < 5}>{t('common.save')}</button>
      </form>
    </Modal>
  );
}

function Templates() {
  const { t } = useTranslation();
  const list = useApi(() => api.get('/message-templates', { silent: true }).then((r) => r.data), []);
  const [editing, setEditing] = useState(null); // null = closed, 'new' = a new one, object = an existing one
  const { run } = useAsync();
  useRefreshListener(['profile'], list.reload);
  if (list.error) return <ErrorState message={errorMessage(list.error)} onRetry={list.reload} />;
  if (list.loading && !list.data) return <Spinner />;
  const items = list.data?.items || [];
  const quota = list.data?.allowed ?? 1;
  const remove = async (id) => {
    const { ok, error } = await run(() => api.delete(`/message-templates/${id}`).then((r) => r.data));
    if (ok) list.reload(); else toast.error(errorMessage(error));
  };
  return (
    <div className="kars-stack-page">
      <h2 className="chars-title"><MessageSquareText size={16} aria-hidden="true" /> {t('profile.templates', { count: items.length, quota })}</h2>
      <p className="kars-muted">{t('profile.templates_intro')}</p>
      {items.length === 0 && <p className="kars-muted">{t('profile.templates_empty')}</p>}
      <ul className="kars-list">
        {items.map((tp) => (
          <li key={tp.id} className="kars-item">
            <div><strong>{tp.name}</strong><p>{tp.body}</p></div>
            <div className="kars-row">
              <button type="button" className="lux-btn lux-btn--sm" onClick={() => setEditing(tp)} aria-label={t('profile.template_edit')}><Pencil size={14} aria-hidden="true" /></button>
              <button type="button" className="lux-btn lux-btn--sm" onClick={() => remove(tp.id)} aria-label={t('common.delete')}><Trash2 size={14} aria-hidden="true" /></button>
            </div>
          </li>
        ))}
      </ul>
      {items.length < quota && <button type="button" className="lux-btn lux-btn-primary" onClick={() => setEditing('new')}>{t('profile.template_new')}</button>}
      {items.length >= quota && quota === 1 && <p className="kars-muted kars-hint">{t('profile.template_quota_one')}</p>}
      {editing && <TemplateEditor key={editing === 'new' ? 'new' : editing.id} template={editing === 'new' ? null : editing} allowed={quota} onSaved={list.reload} onClose={() => setEditing(null)} />}
    </div>
  );
}

/** What changes after the free period, told once, in dates rather than a countdown (brief §9.3). */
function Plan({ profile }) {
  const { t } = useTranslation();
  const s = profile.subscription || {};
  return (
    <div className="kars-stack-page">
      <h2 className="chars-title"><HandCoins size={16} aria-hidden="true" /> {t('profile.plan_title')}</h2>
      <dl className="kars-fields kars-fields--two">
        <div className="kars-field-row"><dt>{t('profile.plan_tier')}</dt><dd>{tierLabel(s.tier)}</dd></div>
        <div className="kars-field-row"><dt>{t('profile.plan_period')}</dt><dd>{s.paid ? t('profile.plan_paid') : s.trial_end ? t('profile.plan_until', { date: formatDate(s.trial_end, { dateStyle: 'long' }) }) : '—'}</dd></div>
        <div className="kars-field-row"><dt>{t('profile.plan_templates')}</dt><dd>{s.templates_allowed ?? 1}</dd></div>
      </dl>
      <p className="kars-muted">{t('profile.plan_after')}</p>
      <Link to="/sales" className="lux-btn lux-btn--sm">{t('sub.see_sales')}</Link>
    </div>
  );
}

/** Profil (brief §4.1, §8): identity, Public / Personnel, catalogue, message templates, settings. */
export default function Profile() {
  const { t, i18n } = useTranslation();
  const { user, signOut, refreshUser } = useAuth();
  const navigate = useNavigate();
  const { colorMode, setColorMode, uiMode, setUiMode } = useOutletContext();
  const [tab, setTab] = useState('identity');
  const [mode, setMode] = useState(null);
  const view = TABS.some((x) => x.key === tab) ? tab : 'identity';
  const profile = useApi(() => api.get('/profile', { silent: true }).then((r) => r.data), []);
  const isVisitor = Boolean(user?.isVisitor);

  useEffect(() => { refreshUser(); }, [refreshUser]);
  useEffect(() => { if (profile.data?.settings) setMode(profile.data.settings.mode); }, [profile.data]);
  useRefreshListener(['profile', 'ads'], profile.reload);

  const changeLanguage = (lng) => {
    i18n.changeLanguage(lng);
    localStorage.setItem('language', lng);
    try {
      const cached = JSON.parse(localStorage.getItem('user') || 'null');
      if (cached) { cached.language = lng; localStorage.setItem('user', JSON.stringify(cached)); }
    } catch { /* ignore malformed cache */ }
    if (user && !user.isVisitor) api.patch('/me', { language: lng }, { silent: true }).catch(() => {});
  };
  const saveMode = async (next) => {
    setMode(next);
    const previous = mode;
    try {
      await api.put('/profile/mode', { mode: next }, { silent: true });
      toast.success(next === 'PUBLIC' ? t('profile.mode_public_done') : t('profile.mode_personal_done'));
      notifyRefresh('profile');
    } catch (err) {
      setMode(previous);
      toast.error(errorMessage(err));
    }
  };
  const toggleHub = async (key) => {
    try { await api.put('/hub/settings', { [key]: !profile.data.settings[key] }); profile.reload(); } catch (err) { toast.error(errorMessage(err)); }
  };

  if (profile.error) return <div className="lux-container kars-page"><ErrorState message={errorMessage(profile.error)} onRetry={profile.reload} /></div>;
  if (profile.loading && !profile.data) return <Spinner full />;
  const p = profile.data;

  return (
    <div className="lux-container kars-page">
      <h1 className="kars-title kars-title--page">{t('nav.profile')}</h1>
      <p className="kars-muted">{t('profile.subtitle')}</p>
      <div className="kars-tabs kars-activity-tabs" role="tablist" aria-label={t('profile.tabs')}>
        {TABS.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={view === x.key} className={`kars-tab ${view === x.key ? 'active' : ''}`} onClick={() => setTab(x.key)}>{t(x.label)}</button>
        ))}
      </div>

      {view === 'identity' && (
        <div className="kars-stack-page">
          <section className="lux-card kars-section"><ProfileFacts profile={p} me /></section>
          {!isVisitor && (
            <section className="lux-card kars-section" aria-labelledby="mode-title">
              <h2 id="mode-title" className="chars-title">{t('profile.mode_title')}</h2>
              <div className="kars-mode" role="radiogroup" aria-labelledby="mode-title">
                <label className="kars-mode-choice">
                  <input type="radio" name="profile-mode" checked={mode === 'PUBLIC'} onChange={() => saveMode('PUBLIC')} />
                  <span><strong>{t('profile.mode_public')}</strong><span>{t('profile.mode_public_hint')}</span></span>
                </label>
                <label className="kars-mode-choice">
                  <input type="radio" name="profile-mode" checked={mode === 'PERSONNEL'} onChange={() => saveMode('PERSONNEL')} />
                  <span><strong>{t('profile.mode_personal')}</strong><span>{t('profile.mode_personal_hint')}</span></span>
                </label>
              </div>
              <p className="kars-muted kars-hint"><Info size={14} aria-hidden="true" /> {t('profile.mode_exact')}</p>
            </section>
          )}
          <nav className="kars-row kars-actions" aria-label={t('profile.links')}>
            <Link to="/myspace" className="lux-btn">{t('nav.myspace')}</Link>
            <Link to="/sales" className="lux-btn">{t('sub.see_sales')}</Link>
            <Link to="/place" className="lux-btn">{t('nav.place')}</Link>
            <Link to="/faq" className="lux-btn">{t('nav.faq')}</Link>
            <Link to="/contact" className="lux-btn">{t('nav.contact')}</Link>
          </nav>
        </div>
      )}
      {view === 'messages' && (isVisitor ? <EmptyState icon={<MessageSquareText size={32} />} title={t('profile.templates_none')} description={t('myspace.visitor_banner')} /> : <Templates />)}
      {view === 'settings' && (
        <div className="kars-stack-page">
          <ProfileForm colorMode={colorMode} setColorMode={setColorMode} uiMode={uiMode} setUiMode={setUiMode} />
          <InstallApp />
          {!isVisitor && p.settings && (
            <section className="lux-card kars-section" aria-labelledby="hub-settings-title">
              <h2 id="hub-settings-title" className="chars-title">{t('hub.settings')}</h2>
              <label className="kars-switch">
                <input type="checkbox" checked={p.settings.activity_visible} onChange={() => toggleHub('activity_visible')} />
                <span>{t('hub.visible_label')}</span>
              </label>
              <p className="kars-muted kars-hint">{t('hub.settings_hint')}</p>
              <label className="kars-switch">
                <input type="checkbox" checked={p.settings.hub_promotion} onChange={() => toggleHub('hub_promotion')} />
                <span>{t('hub.promotion_label')}</span>
              </label>
            </section>
          )}
          <div className="toggle-pill kars-lang" role="group" aria-label={t('nav.language')}>
            <Languages size={14} aria-hidden="true" />
            <button type="button" className={`toggle-item ${i18n.language.startsWith('fr') ? 'active' : ''}`} aria-pressed={i18n.language.startsWith('fr')} onClick={() => changeLanguage('fr')}>FR</button>
            <button type="button" className={`toggle-item ${i18n.language.startsWith('en') ? 'active' : ''}`} aria-pressed={i18n.language.startsWith('en')} onClick={() => changeLanguage('en')}>EN</button>
          </div>
          <button type="button" className="lux-btn" onClick={() => { signOut(); navigate('/onboarding'); }}><LogOut size={16} aria-hidden="true" /> {t('nav.logout')}</button>
        </div>
      )}
      {view === 'plan' && <Plan profile={p} />}
      <Link to="/hub" className="kars-back">{t('nav.hub')}</Link>
    </div>
  );
}
