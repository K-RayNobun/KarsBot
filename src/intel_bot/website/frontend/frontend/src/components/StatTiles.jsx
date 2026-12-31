import { useTranslation } from 'react-i18next';

/**
 * Bento tiles of figures (design review §2): one gutter, tiles tinted by
 * meaning rather than bordered, the first one may span the row. A tile shows
 * a figure in bold tight type, its label in caption type; nothing invented.
 */
export function StatTiles({ items, wideFirst = false, faces, facesLabel }) {
  return (
    <div className={`kars-bento${wideFirst ? ' kars-bento--lead' : ''}`}>
      {items.map((it) => (
        <div key={it.key} className={`kars-tile ${it.tone ? `kars-tile--${it.tone}` : ''} ${wideFirst && it === items[0] ? 'kars-bento--wide' : ''}`}>
          <span className="kars-tile-value">{it.value === null || it.value === undefined || it.value === '' ? '—' : it.value}</span>
          <span className="kars-tile-label">{it.label}</span>
          {it.hint && <span className="kars-tile-hint">{it.hint}</span>}
          {it.extra}
        </div>
      ))}
      {faces && faces.length > 0 && (
        <div className="kars-tile">
          <Facepile faces={faces} />
          <span className="kars-tile-label">{facesLabel}</span>
        </div>
      )}
    </div>
  );
}

/** Overlapping avatars (initials), then the overflow as "+N". */
export function Facepile({ faces, max = 5 }) {
  const { t } = useTranslation();
  const shown = faces.slice(0, max);
  const more = faces.length - shown.length;
  return (
    <span className="kars-facepile" role="img" aria-label={t('top.active_members', { count: faces.length })}>
      {shown.map((f) => (
        <span key={f.id} title={f.name} aria-hidden="true">{String(f.name || '?').slice(0, 2).toUpperCase()}</span>
      ))}
      {more > 0 && <span className="kars-facepile--more" aria-hidden="true">+{more}</span>}
    </span>
  );
}
