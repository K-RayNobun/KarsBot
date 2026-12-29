import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { Plus, Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useApi, useDebounce, useRefreshListener } from '../lib/hooks';
import { useAuth } from '../lib/auth.jsx';
import { EmptyState, ErrorState, Skeleton } from '../components/Feedback';
import { TextInput } from '../components/FormFields';
import Modal from '../components/Modal';
import PostCard from '../components/place/PostCard';
import PostForm from '../components/place/PostForm';

const TABS = [
  { key: 'demand', type: 'DEMAND', label: 'place.tab.demand' },
  { key: 'promotion', type: 'PROMOTION', label: 'place.tab.promotion' },
  { key: 'mine', type: null, label: 'place.tab.mine' },
];

/** The "Place": recherches / promotions / my posts, with search (q, city) and publishing. */
export default function Place() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { user } = useAuth();
  const [sp, setSp] = useSearchParams();
  const tab = TABS.some((x) => x.key === sp.get('tab')) ? sp.get('tab') : 'demand';
  const qParam = sp.get('q') || '';
  const cityParam = sp.get('city') || '';
  const [qInput, setQInput] = useState(qParam);
  const [cityInput, setCityInput] = useState(cityParam);
  const [publish, setPublish] = useState(false);

  const setParams = useCallback((patch) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => {
      if (!v) next.delete(k);
      else next.set(k, v);
    });
    setSp(next, { replace: true });
  }, [sp, setSp]);

  // Debounced search (350ms) -> URL params; inputs follow when the params change (back button, reset).
  const dq = useDebounce(qInput, 350);
  const dc = useDebounce(cityInput, 350);
  useEffect(() => { if (dq !== qParam) setParams({ q: dq }); }, [dq]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (dc !== cityParam) setParams({ city: dc }); }, [dc]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (qParam !== dq) setQInput(qParam); }, [qParam]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (cityParam !== dc) setCityInput(cityParam); }, [cityParam]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = TABS.find((x) => x.key === tab);
  const feed = useApi(
    () => (current.type
      ? api.get('/platform/feed', { params: { type: current.type, q: qParam || undefined, city: cityParam || undefined }, silent: true })
      : api.get('/platform/mine', { silent: true })
    ).then((r) => r.data),
    [tab, qParam, cityParam]
  );
  useRefreshListener(['place'], feed.reload);

  const isVisitor = Boolean(user?.isVisitor);
  const posts = feed.data || [];

  return (
    <div className="lux-container kars-page">
      <header className="kars-page-head">
        <div>
          <h1 className="serif kars-title kars-title--page">{t('place.title')}</h1>
          <p className="kars-muted">{t('place.subtitle')}</p>
        </div>
        {!isVisitor && (
          <button type="button" className="lux-btn lux-btn-primary" onClick={() => setPublish(true)}>
            <Plus size={18} aria-hidden="true" /> {t('place.publish')}
          </button>
        )}
      </header>

      <div className="kars-tabs" role="tablist" aria-label={t('place.tabs')}>
        {TABS.map((x) => (
          <button key={x.key} type="button" role="tab" aria-selected={tab === x.key} className={`kars-tab ${tab === x.key ? 'active' : ''}`} onClick={() => setParams({ tab: x.key })}>
            {t(x.label)}
          </button>
        ))}
      </div>

      {current.type && (
        <div className="search-container kars-search-row">
          <div className="search-input-wrapper">
            <label htmlFor="place-q" className="kars-sr">{t('place.search')}</label>
            <div className="search-icon-pos" aria-hidden="true"><Search size={20} /></div>
            <input id="place-q" type="search" className="search-input" placeholder={t('place.search_placeholder')} value={qInput} onChange={(e) => setQInput(e.target.value)} />
          </div>
          <TextInput id="place-city" label={t('car.city')} value={cityInput} onChange={(e) => setCityInput(e.target.value)} placeholder="Douala, Yaoundé…" />
        </div>
      )}

      {feed.error && <ErrorState message={feed.error.message} onRetry={feed.reload} />}
      {feed.loading && !feed.data && <div className="kars-post-grid" aria-hidden="true">{Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="kars-skeleton--row" />)}</div>}
      {!feed.error && !feed.loading && posts.length === 0 && (
        <EmptyState
          icon={<Search size={32} />}
          title={t(`place.empty.${tab}`)}
          description={t('place.empty_hint')}
          action={!isVisitor && current.type ? (
            <button type="button" className="lux-btn lux-btn-primary" onClick={() => setPublish(true)}>{t('place.publish')}</button>
          ) : null}
        />
      )}
      <ul className="kars-post-grid" aria-busy={feed.loading}>
        {posts.map((p) => <li key={p.id}><PostCard post={p} /></li>)}
      </ul>

      <Modal open={publish} onClose={() => setPublish(false)} title={t('place.publish')} wide>
        <PostForm type={tab === 'promotion' ? 'PROMOTION' : 'DEMAND'} onCreated={(post) => { setPublish(false); navigate(`/place/${post.id}`); }} />
      </Modal>
    </div>
  );
}
