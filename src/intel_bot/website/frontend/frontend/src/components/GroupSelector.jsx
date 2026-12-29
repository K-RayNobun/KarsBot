import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { CheckBox } from './FormFields';
import { EmptyState, ErrorState, Skeleton } from './Feedback';

export const DEFAULT_MAX_GROUPS = 5;

/**
 * Checkbox list of WhatsApp groups with a selection cap.
 * Fully controlled: `selected` is an array of group ids.
 */
export default function GroupSelector({ groups, loading, error, selected, onChange, max = DEFAULT_MAX_GROUPS, onRetry, title }) {
  const { t } = useTranslation();
  const titleId = useId();
  const unlimited = max === null || max === Infinity;
  const atCap = !unlimited && selected.length >= max;

  const toggle = (id) => {
    if (selected.includes(id)) {
      onChange(selected.filter((x) => x !== id));
      return;
    }
    if (atCap) return;
    onChange([...selected, id]);
  };

  const selectTop = () => onChange((groups || []).slice(0, unlimited ? groups.length : max).map((g) => g.id));

  return (
    <div className="kars-group-selector">
      <div className="kars-group-head">
        {title && <h3 id={titleId} className="chars-title">{title}</h3>}
        <p className="kars-hint">
          {unlimited
            ? t('groups.unlimited')
            : t('groups.max_hint', { max, count: selected.length })}
        </p>
        {!loading && !error && groups.length > 0 && (
          <button type="button" className="lux-btn lux-btn--sm" onClick={selectTop}>
            {unlimited ? t('groups.select_all') : t('groups.select_top', { max })}
          </button>
        )}
      </div>

      {loading && (
        <div className="kars-group-list" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => <Skeleton key={i} className="kars-skeleton--row" />)}
        </div>
      )}
      {error && <ErrorState message={error.message} onRetry={onRetry} />}
      {!loading && !error && groups.length === 0 && (
        <EmptyState title={t('groups.empty')} description={t('groups.empty_hint')} />
      )}
      {!loading && !error && groups.length > 0 && (
        <div className="kars-group-list" role="group" aria-labelledby={title ? titleId : undefined} aria-busy={loading}>
          {groups.map((g) => {
            const checked = selected.includes(g.id);
            return (
              <CheckBox
                key={g.id}
                label={g.subject || g.id}
                hint={t('groups.participants', { count: g.participants_count ?? 0 })}
                checked={checked}
                disabled={!checked && atCap}
                onChange={() => toggle(g.id)}
                className={`kars-group ${checked ? 'is-selected' : ''}`}
              />
            );
          })}
        </div>
      )}
    </div>
  );
}
