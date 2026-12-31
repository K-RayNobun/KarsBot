import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Download, LayoutGrid, List, Search, Sliders, X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, downloadCsv } from '../lib/api';
import { useApi, useDebounce, useRefreshListener } from '../lib/hooks';
import { CardGridSkeleton, CarTable, CarCard } from '../components/CarCard';
import { EmptyState, ErrorState } from '../components/Feedback';
import { NumberInput, SelectInput } from '../components/FormFields';
import ViewSwitch from '../components/hub/ViewSwitch';

const PAGE_SIZE = 24;
const ADVANCED_KEYS = ['city', 'brand', 'minPrice', 'maxPrice', 'minYear', 'maxYear', 'badge'];
const BADGE_FILTERS = [['', 'badge.all'], ['new', 'badge.NEW'], ['opportunity', 'badge.UNDER'], ['flash', 'badge.FLASH'], ['urgent', 'badge.URGENT'], ['mine', 'badge.MINE']];

const SORTS = ['recent', 'price_asc', 'price_desc'];

export default function Registry() {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  // The search button of the top bar lands here, cursor in the field.
  useEffect(() => {
    if (sp.get('focus') !== 'search') return;
    document.querySelector('input[type=search]')?.focus();
    const next = new URLSearchParams(sp);
    next.delete('focus');
    setSp(next, { replace: true });
  }, [sp, setSp]);
  const [qInput, setQInput] = useState(sp.get('q') || '');
  const [filtersOpen, setFiltersOpen] = useState(() => ADVANCED_KEYS.some((k) => sp.get(k)));
  const [view, setView] = useState(sp.get('view') === 'list' ? 'list' : 'grid');
  const [exporting, setExporting] = useState(false);

  const params = useMemo(() => ({
    type: sp.get('type') === 'ACHAT' ? 'ACHAT' : 'VENTE',
    q: sp.get('q') || '',
    city: sp.get('city') || '',
    brand: sp.get('brand') || '',
    minPrice: sp.get('minPrice') || '',
    maxPrice: sp.get('maxPrice') || '',
    minYear: sp.get('minYear') || '',
    maxYear: sp.get('maxYear') || '',
    sort: SORTS.includes(sp.get('sort')) ? sp.get('sort') : 'recent',
    badge: sp.get('badge') || '',
    page: Math.max(1, parseInt(sp.get('page') || '1', 10) || 1),
  }), [sp]);

  const setParams = useCallback((patch) => {
    const next = new URLSearchParams(sp);
    Object.entries(patch).forEach(([k, v]) => {
      if (v === '' || v == null || v === undefined) next.delete(k);
      else next.set(k, String(v));
    });
    setSp(next, { replace: true });
  }, [sp, setSp]);

  // Server-side search, debounced 350ms.
  const debouncedQ = useDebounce(qInput, 350);
  useEffect(() => {
    if (debouncedQ !== params.q) setParams({ q: debouncedQ, page: 1 });
  }, [debouncedQ]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (params.q !== debouncedQ) setQInput(params.q);
  }, [params.q]); // eslint-disable-line react-hooks/exhaustive-deps

  const { type, q, city, brand, minPrice, maxPrice, minYear, maxYear, sort, page, badge } = params;
  const { data, loading, error, reload } = useApi(
    () => api.get('/ads', { params: { type, q: q || undefined, city: city || undefined, brand: brand || undefined, minPrice: minPrice || undefined, maxPrice: maxPrice || undefined, minYear: minYear || undefined, maxYear: maxYear || undefined, sort, page, limit: PAGE_SIZE, badge: badge || undefined } }).then((r) => r.data),
    [type, q, city, brand, minPrice, maxPrice, minYear, maxYear, sort, page, badge]
  );
  const facets = useApi(() => api.get('/ads/facets', { silent: true }).then((r) => r.data), []);
  useRefreshListener(['ads'], () => reload());

  const hasFilters = Boolean(q || city || brand || minPrice || maxPrice || minYear || maxYear || sort !== 'recent' || badge);
  const reset = () => {
    setQInput('');
    setParams({ q: '', city: '', brand: '', minPrice: '', maxPrice: '', minYear: '', maxYear: '', sort: 'recent', page: 1, badge: '' });
  };

  const exportCsv = async () => {
    setExporting(true);
    try {
      const qs = new URLSearchParams({ type, q, city, brand, minPrice, maxPrice, minYear, maxYear, sort, badge });
      ADVANCED_KEYS.concat(['q']).forEach((k) => { if (!qs.get(k)) qs.delete(k); });
      await downloadCsv(`/ads/export?${qs.toString()}`, `kars-${type.toLowerCase()}-${new Date().toISOString().slice(0, 10)}.csv`);
    } finally {
      setExporting(false);
    }
  };

  const items = data?.items || [];
  const total = data?.total || 0;
  const pages = data?.pages || 1;
  const showSkeleton = loading && !data;

  return (
    <div className="lux-container kars-page">
      <header className="kars-page-head">
        <div>
          <h1 className="serif kars-title kars-title--page">{t('registry.title')}</h1>
          <p className="kars-muted">{t('registry.subtitle')}</p>
        </div>
        <div className="kars-row">
          <ViewSwitch view="list" type={sp.get('type') === 'ACHAT' ? 'ACHAT' : 'VENTE'} />
          <button type="button" className="kars-icon-btn" onClick={() => setView('grid')} aria-label={t('registry.view_grid')} aria-pressed={view === 'grid'} disabled={view === 'grid'}>
            <LayoutGrid size={20} aria-hidden="true" />
          </button>
          <button type="button" className="kars-icon-btn" onClick={() => setView('list')} aria-label={t('registry.view_list')} aria-pressed={view === 'list'} disabled={view === 'list'}>
            <List size={20} aria-hidden="true" />
          </button>
        </div>
      </header>

      <div className="kars-tabs" role="tablist" aria-label={t('registry.type_label')}>
        {['VENTE', 'ACHAT'].map((tp) => (
          <button
            key={tp}
            type="button"
            role="tab"
            aria-selected={type === tp}
            className={`kars-tab ${type === tp ? 'active' : ''}`}
            onClick={() => setParams({ type: tp, page: 1 })}
          >
            {t(`registry.type.${tp}`)}
          </button>
        ))}
      </div>

      <div className="search-container">
        <div className="search-input-wrapper">
          <label htmlFor="registry-q" className="kars-sr">{t('registry.search_label')}</label>
          <div className="search-icon-pos" aria-hidden="true"><Search size={20} /></div>
          <input
            id="registry-q"
            type="search"
            className="search-input"
            placeholder={t('registry.search_placeholder')}
            value={qInput}
            onChange={(e) => setQInput(e.target.value)}
          />
          <button
            type="button"
            className={`advanced-btn ${filtersOpen ? 'active' : ''}`}
            onClick={() => setFiltersOpen((v) => !v)}
            aria-expanded={filtersOpen}
            aria-controls="registry-filters"
          >
            <Sliders size={16} aria-hidden="true" /> <span className="hide-mobile">{t('registry.filters')}</span>
          </button>
        </div>

        <div className="kars-chips kars-chips--filters" role="group" aria-label={t('registry.badge_filter')}>
          {BADGE_FILTERS.map(([value, key]) => (
            <button key={value} type="button" className={`kars-chip-btn ${badge === value ? 'active' : ''}`} aria-pressed={badge === value}
              onClick={() => setParams({ badge: value, page: 1 })}>{t(key)}</button>
          ))}
        </div>
        {data?.expanded?.length > 0 && (
          <p className="kars-muted kars-hint">{t('registry.expanded', { words: data.expanded.join(', ') })}</p>
        )}
        <div className="kars-row kars-row--between kars-toolbar">
          <p className="kars-muted" aria-live="polite">{loading ? t('common.loading') : t('registry.results', { count: total })}</p>
          <div className="kars-row">
            <label htmlFor="registry-sort" className="kars-sr">{t('registry.sort_label')}</label>
            <select
              id="registry-sort"
              className="kars-input kars-input--inline"
              value={sort}
              onChange={(e) => setParams({ sort: e.target.value, page: 1 })}
            >
              {SORTS.map((s) => <option key={s} value={s}>{t(`registry.sort.${s}`)}</option>)}
            </select>
            <button type="button" className="lux-btn lux-btn--sm" onClick={exportCsv} disabled={exporting || total === 0}>
              <Download size={16} aria-hidden="true" /> {exporting ? t('common.loading') : t('registry.export')}
            </button>
          </div>
        </div>

        {filtersOpen && (
          <div className="advanced-panel" id="registry-filters">
            <div className="filter-grid">
              <SelectInput id="f-brand" label={t('registry.filter.brand')} value={brand} onChange={(e) => setParams({ brand: e.target.value, page: 1 })}>
                <option value="">{t('common.all')}</option>
                {(facets.data?.brands || []).map((b) => <option key={b.value} value={b.value}>{b.value} ({b.count})</option>)}
              </SelectInput>
              <SelectInput id="f-city" label={t('registry.filter.city')} value={city} onChange={(e) => setParams({ city: e.target.value, page: 1 })}>
                <option value="">{t('common.all')}</option>
                {(facets.data?.cities || []).map((c) => <option key={c.value} value={c.value}>{c.value} ({c.count})</option>)}
              </SelectInput>
              <NumberInput id="f-minprice" label={t('registry.filter.min_price')} value={minPrice} onChange={(e) => setParams({ minPrice: e.target.value, page: 1 })} min={0} placeholder="0" />
              <NumberInput id="f-maxprice" label={t('registry.filter.max_price')} value={maxPrice} onChange={(e) => setParams({ maxPrice: e.target.value, page: 1 })} min={0} placeholder="10 000 000" />
              <NumberInput id="f-minyear" label={t('registry.filter.min_year')} value={minYear} onChange={(e) => setParams({ minYear: e.target.value, page: 1 })} min={1900} max={2100} placeholder="2010" />
              <NumberInput id="f-maxyear" label={t('registry.filter.max_year')} value={maxYear} onChange={(e) => setParams({ maxYear: e.target.value, page: 1 })} min={1900} max={2100} placeholder="2026" />
            </div>
            <button type="button" className="lux-btn" onClick={reset} disabled={!hasFilters}>
              <X size={16} aria-hidden="true" /> {t('registry.reset')}
            </button>
          </div>
        )}
      </div>

      {error && <ErrorState message={error.message} onRetry={reload} />}
      {!error && showSkeleton && <CardGridSkeleton count={8} />}

      {!error && !showSkeleton && items.length === 0 && (
        <EmptyState
          icon={<Search size={32} />}
          title={t('registry.empty_title')}
          description={hasFilters ? t('registry.empty_filtered') : t('registry.empty')}
          action={hasFilters ? (
            <button type="button" className="lux-btn lux-btn-primary" onClick={reset}>{t('registry.reset')}</button>
          ) : type === 'ACHAT' ? (
            <button type="button" className="lux-btn lux-btn-primary" onClick={() => setParams({ type: 'VENTE' })}>{t('registry.see_sale')}</button>
          ) : null}
        />
      )}

      {!error && !showSkeleton && items.length > 0 && (
        <div className={loading ? 'kars-is-loading' : ''} aria-busy={loading}>
          {view === 'grid' ? (
            <div className="lux-grid">
              {items.map((car) => <CarCard key={car.id} car={car} />)}
            </div>
          ) : (
            <CarTable cars={items} />
          )}
        </div>
      )}

      {!error && !loading && pages > 1 && (
        <nav className="kars-pagination" aria-label={t('registry.pagination')}>
          <button type="button" className="lux-btn lux-btn--sm" onClick={() => setParams({ page: page - 1 })} disabled={page <= 1}>
            <ChevronLeft size={16} aria-hidden="true" /> {t('common.prev')}
          </button>
          <span className="kars-page-info">{t('registry.page', { page, pages })} <span className="kars-muted">({t('registry.results', { count: total })})</span></span>
          <button type="button" className="lux-btn lux-btn--sm" onClick={() => setParams({ page: page + 1 })} disabled={page >= pages}>
            {t('common.next')} <ChevronRight size={16} aria-hidden="true" />
          </button>
        </nav>
      )}
    </div>
  );
}
