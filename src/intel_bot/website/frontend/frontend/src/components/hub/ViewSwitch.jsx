import { useNavigate, useSearchParams } from 'react-router-dom';
import { Layers, List } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The view toggle, one destination at a time (UI audit §3.2): no paired
 * button anymore — in Swipe mode a single Liste icon, in List mode a single
 * Swipe icon. The Hub always reopens in Swipe (audit §3.2 persistence rule).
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
  if (view === 'swipe') {
    return (
      <button type="button" className="kars-viewswitch" onClick={() => go('list')} aria-label={t('hub.view.list')} title={t('hub.view.list')}>
        <List size={20} strokeWidth={2.6} aria-hidden="true" />
      </button>
    );
  }
  return (
    <button type="button" className="kars-viewswitch" onClick={() => go('swipe')} aria-label={t('hub.view.swipe')} title={t('hub.view.swipe')}>
      <Layers size={20} strokeWidth={2.6} aria-hidden="true" />
    </button>
  );
}
