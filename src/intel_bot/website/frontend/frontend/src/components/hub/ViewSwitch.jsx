import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

/**
 * The discreet selector at the top of the Hub (brief §4.2): Swipe (the
 * full-screen stream, default) or Liste (the stacked directory). The same
 * control sits on both screens, so the gesture reads the same in both.
 */
export default function ViewSwitch({ view, type, scope }) {
  const { t } = useTranslation();
  const [sp] = useSearchParams();
  const navigate = useNavigate();
  const currentType = type || sp.get('type') || 'VENTE';
  const currentScope = scope || sp.get('scope') || 'mine';
  const go = (target) => {
    const qs = `type=${currentType === 'ACHAT' ? 'ACHAT' : 'VENTE'}${currentScope === 'community' ? '&scope=community' : ''}`;
    navigate(target === 'swipe' ? `/hub?${qs}` : `/?${qs}`);
  };
  return (
    <div className="kars-seg" role="group" aria-label={t('hub.view_label')}>
      <button type="button" aria-pressed={view === 'swipe'} onClick={() => go('swipe')}>{t('hub.view.swipe')}</button>
      <button type="button" aria-pressed={view === 'list'} onClick={() => go('list')}>{t('hub.view.list')}</button>
    </div>
  );
}
