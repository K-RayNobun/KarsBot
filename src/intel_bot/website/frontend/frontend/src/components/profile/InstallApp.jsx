import { useEffect, useState } from 'react';
import { Download } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { canInstallSubscribe, installApp, isInstallable } from '../../lib/pwa';

/**
 * "Installer l'application" (brief: 95 % of the use is installed): shown only
 * when the browser offers the installation; says so honestly otherwise.
 */
export default function InstallApp() {
  const { t } = useTranslation();
  const [offered, setOffered] = useState(isInstallable);
  const [installed, setInstalled] = useState(() => window.matchMedia('(display-mode: standalone)').matches);
  useEffect(() => canInstallSubscribe(setOffered), []);
  const install = async () => {
    const outcome = await installApp();
    if (outcome === 'accepted' || (outcome !== 'unavailable' && window.matchMedia('(display-mode: standalone)').matches)) setInstalled(true);
    else if (outcome === 'unavailable') toast(t('pwa.install_unavailable'));
  };
  if (installed) return null;
  return (
    <section className="lux-card kars-section" aria-labelledby="install-title">
      <h2 id="install-title" className="chars-title"><Download size={16} aria-hidden="true" /> {t('pwa.install')}</h2>
      <p className="kars-muted">{t('pwa.install_hint')}</p>
      <button type="button" className="lux-btn lux-btn-primary" disabled={!offered} onClick={install}>
        <Download size={18} aria-hidden="true" /> {t('pwa.install')}
      </button>
    </section>
  );
}
