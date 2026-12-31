import { useSearchParams } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * The Annonces / Demandes toggle, one destination at a time (UI audit §3.2):
 * on sales a lone "Demandes" at the far right, on demands a lone "Annonces".
 */
export default function TypeSwitch({ className = '' }) {
  const { t } = useTranslation();
  const [sp, setSp] = useSearchParams();
  const type = sp.get('type') === 'ACHAT' ? 'ACHAT' : 'VENTE';
  const go = () => {
    const next = new URLSearchParams(sp);
    if (type === 'VENTE') next.set('type', 'ACHAT'); else next.delete('type');
    next.delete('page');
    setSp(next, { replace: true });
  };
  return (
    <button type="button" className={`kars-typeswitch ${className}`} onClick={go}
      aria-label={type === 'VENTE' ? t('hub.go_demands_aria') : t('hub.go_ads_aria')}>
      {type === 'VENTE' ? t('hub.go_demands') : t('hub.go_ads')}
      <ChevronRight size={15} strokeWidth={2.6} aria-hidden="true" />
    </button>
  );
}
