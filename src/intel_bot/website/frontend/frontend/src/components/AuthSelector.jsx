import { useEffect, useState } from 'react';
import { loadConfig } from '../lib/config';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useAsync } from '../lib/hooks';

/** Entry screen: sign in, create an account, or browse as a read-only visitor. */
export default function AuthSelector() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const [error, setError] = useState('');
  const [demo, setDemo] = useState(null); // { identifier, password } when the deployment is a demo
  const { run, pending } = useAsync();
  useEffect(() => { loadConfig().then((c) => setDemo(c.demo ? c.demo : null)); }, []);

  const enterDemo = async () => {
    setError('');
    const { ok, data, error: err } = await run(() => api.post('/login', { identifier: demo.identifier, password: demo.password }, { silent: true }));
    if (ok) {
      signIn(data.data.token, data.data.user);
      toast(t('demo.toast'), { icon: '🎭', duration: 6000 });
      navigate('/hub');
      return;
    }
    setError(errorMessage(err, t('demo.failed')));
  };

  const visitor = async () => {
    setError('');
    const { ok, data, error: err } = await run(() => api.post('/visitor-login', {}, { silent: true }));
    if (ok) {
      signIn(data.data.token, data.data.user);
      navigate('/onboarding/sync');
      return;
    }
    setError(errorMessage(err, t('auth.visitor_failed')));
  };

  return (
    <div className="onboarding-screen">
      <div className="welcome-card">
        <img src="/brand/kars-mark.png" alt="" width="72" height="112" className="kars-welcome-logo" decoding="async" />
        <h1 className="serif kars-title">{t('welcome.title')}</h1>
        <p className="welcome-text">{t('welcome.subtitle')}</p>

        {error && <p className="kars-inline-error" role="alert">{error}</p>}

        <div className="kars-stack">
          <button type="button" className="lux-btn lux-btn-primary" onClick={() => navigate('/onboarding/signup')}>
            {t('welcome.create_account')}
          </button>
          <button type="button" className="lux-btn" onClick={() => navigate('/onboarding/login')}>
            {t('welcome.sign_in')}
          </button>
          <button type="button" className="lux-btn lux-btn--ghost" onClick={visitor} disabled={pending}>
            {pending ? t('common.loading') : t('welcome.visitor')}
          </button>
        </div>
        {demo && (
          <button type="button" className="lux-btn lux-btn-primary" onClick={enterDemo} disabled={pending}>
            {t('demo.enter')}
          </button>
        )}
        {demo && <p className="kars-hint kars-center">{t('demo.hint')}</p>}
        <p className="kars-hint kars-center">{t('welcome.visitor_hint')}</p>
      </div>
    </div>
  );
}
