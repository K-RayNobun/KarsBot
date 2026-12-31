import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { RotateCcw, SlidersHorizontal, X } from 'lucide-react';
import {
  BORDERS, FONTS, ICON_FAMILIES, REDS, RENDER_MODES,
  resetCalibration, setCalibration, useCalibration,
} from '../../lib/calibration';

const TABS = [
  { key: 'fonts', label: 'cal.tab_fonts' },
  { key: 'reds', label: 'cal.tab_reds' },
  { key: 'borders', label: 'cal.tab_borders' },
  { key: 'icons', label: 'cal.tab_icons' },
  { key: 'render', label: 'cal.tab_render' },
];

/**
 * The visual calibration widget of the UI audit (§6): a compact, draggable,
 * tabbed panel that tries fonts, reds, borders, icon families and icon render
 * modes live on the demo. Temporary test equipment — demo deployments only.
 */
export default function CalibrationWidget() {
  const { t } = useTranslation();
  const cal = useCalibration();
  const [open, setOpen] = useState(false);
  const [tab, setTab] = useState('fonts');
  const [pos, setPos] = useState(() => ({ x: 12, y: 0.72 })); // x in px from left, y as fraction of viewport height
  const drag = useRef(null); // { startX, startY, origX, origY }

  const onPointerDown = (e) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    drag.current = { startX: e.clientX, startY: e.clientY, origX: pos.x, origY: pos.y, moved: false };
    e.currentTarget.setPointerCapture(e.pointerId);
  };
  const onPointerMove = useCallback((e) => {
    const d = drag.current;
    if (!d) return;
    const dx = e.clientX - d.startX;
    const dy = e.clientY - d.startY;
    if (Math.abs(dx) > 3 || Math.abs(dy) > 3) d.moved = true;
    const maxX = window.innerWidth - 60;
    const maxY = window.innerHeight - 60;
    setPos({
      x: Math.min(Math.max(-40, d.origX + dx), maxX),
      y: Math.min(Math.max(0.04, d.origY + dy / window.innerHeight), maxY / window.innerHeight),
    });
  }, []);
  const onPointerUp = (e) => {
    const d = drag.current;
    drag.current = null;
    try { e.currentTarget.releasePointerCapture(e.pointerId); } catch { /* already released */ }
    // A plain tap on the header of the closed widget opens it.
    if (d && !d.moved && !open) setOpen(true);
  };

  const pick = (key, value) => setCalibration({ [key]: value });

  useEffect(() => { setPos((p) => ({ ...p, y: Math.min(p.y, (window.innerHeight - 80) / window.innerHeight) })); }, [open]);

  const redsRow = (r) => (
    <button
      key={r.key}
      type="button"
      className={`cal-swatch ${cal.red === r.key ? 'cal-swatch--on' : ''}`}
      onClick={() => pick('red', r.key)}
      title={r.label}
      aria-pressed={cal.red === r.key}
    >
      <span className="cal-swatch-dot" style={{ background: r.value }} />
      <span className="cal-swatch-dot cal-swatch-dot--light" style={{ background: r.valueLight }} />
      <span className="cal-swatch-label">{r.label}</span>
    </button>
  );

  return (
    <div
      className={`cal-widget ${open ? 'cal-widget--open' : ''}`}
      style={{ left: `${pos.x}px`, top: `${Math.round(pos.y * 100)}%` }}
      role="dialog"
      aria-label={t('cal.title')}
    >
      <div
        className="cal-head"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span className="cal-head-title">{t('cal.title')}</span>
        {open && (
          <>
            <button type="button" className="cal-head-btn" onClick={() => resetCalibration()} title={t('cal.reset')} aria-label={t('cal.reset')}>
              <RotateCcw size={13} aria-hidden="true" />
            </button>
            <button type="button" className="cal-head-btn" onClick={() => setOpen(false)} title={t('common.close')} aria-label={t('common.close')}>
              <X size={13} aria-hidden="true" />
            </button>
          </>
        )}
      </div>

      {open && (
        <>
          <div className="cal-tabs" role="tablist" aria-label={t('cal.title')}>
            {TABS.map((x) => (
              <button
                key={x.key}
                type="button"
                role="tab"
                aria-selected={tab === x.key}
                className={`cal-tab ${tab === x.key ? 'cal-tab--on' : ''}`}
                onClick={() => setTab(x.key)}
              >{t(x.label)}</button>
            ))}
          </div>
          <div className="cal-body">
            {tab === 'fonts' && (
              <div className="cal-list">
                {FONTS.map((f) => (
                  <button key={f.key} type="button" className={`cal-option ${cal.font === f.key ? 'cal-option--on' : ''}`} aria-pressed={cal.font === f.key} style={{ fontFamily: f.value }} onClick={() => pick('font', f.key)}>
                    {f.label}
                  </button>
                ))}
              </div>
            )}
            {tab === 'reds' && <div className="cal-list">{REDS.map(redsRow)}</div>}
            {tab === 'borders' && (
              <div className="cal-list">
                {BORDERS.map((b) => (
                  <button key={b.key} type="button" className={`cal-option ${cal.border === b.key ? 'cal-option--on' : ''}`} aria-pressed={cal.border === b.key} onClick={() => pick('border', b.key)}>
                    <span className="cal-border-sample" style={{ borderWidth: b.width === '0px' ? '1px' : b.width, borderStyle: b.style }} />
                    {b.label}
                  </button>
                ))}
              </div>
            )}
            {tab === 'icons' && (
              <div className="cal-list">
                {ICON_FAMILIES.map((f) => (
                  <button key={f.key} type="button" className={`cal-option ${cal.icons === f.key ? 'cal-option--on' : ''}`} aria-pressed={cal.icons === f.key} onClick={() => pick('icons', f.key)}>
                    {f.label}
                  </button>
                ))}
                <p className="cal-note">{t('cal.icons_note')}</p>
              </div>
            )}
            {tab === 'render' && (
              <div className="cal-list">
                {RENDER_MODES.map((m) => (
                  <button key={m.key} type="button" className={`cal-option ${cal.render === m.key ? 'cal-option--on' : ''}`} aria-pressed={cal.render === m.key} onClick={() => pick('render', m.key)}>
                    {m.label}
                  </button>
                ))}
                <p className="cal-note">{t('cal.render_note')}</p>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
