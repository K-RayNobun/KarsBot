import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { ArrowLeft, Eye, EyeOff, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api, errorMessage } from '../lib/api';
import { useAuth } from '../lib/auth.jsx';
import { useAsync } from '../lib/hooks';
import { SelectInput, TextInput } from './FormFields';

/** Sign in (`/login`) or create account (`/register`). type: 'LOGIN' | 'SIGNUP'. */
export default function AuthForm({ type }) {
  const { t, i18n } = useTranslation();
  const navigate = useNavigate();
  const { signIn } = useAuth();
  const [form, setForm] = useState({ identifier: '', password: '', full_name: '', language: i18n.language.startsWith('en') ? 'en' : 'fr', account_mode: 'PERSONNEL' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const { run, pending } = useAsync();
  const isSignup = type === 'SIGNUP';

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    const body = isSignup
      ? { identifier: form.identifier.trim(), password: form.password, full_name: form.full_name.trim() || undefined, language: form.language, account_mode: form.account_mode }
      : { identifier: form.identifier.trim(), password: form.password };
    const { ok, data, error: err } = await run(() => api.post(isSignup ? '/register' : '/login', body, { silent: true }));
    if (ok) {
      signIn(data.data.token, data.data.user);
      navigate('/onboarding/sync');
      return;
    }
    const status = err?.response?.status;
    const msg = errorMessage(err, t('auth.failed'));
    setError(status === 429 ? `${msg} ${t('auth.throttled')}` : msg);
  };

  return (
    <div className="onboarding-screen">
      <div className="auth-form">
        <Link to="/onboarding" className="kars-back">
          <ArrowLeft size={16} aria-hidden="true" /> {t('common.back')}
        </Link>
        <h2 className="serif kars-title kars-title--sm">{isSignup ? t('auth.signup_title') : t('auth.login_title')}</h2>
        <p className="kars-muted">{isSignup ? t('auth.signup_subtitle') : t('auth.login_subtitle')}</p>

        {error && <p className="kars-inline-error" role="alert">{error}</p>}

        <form className="kars-form" onSubmit={handleSubmit}>
          {isSignup && (
            <TextInput
              label={t('auth.full_name')}
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              autoComplete="name"
              maxLength={80}
            />
          )}
          <TextInput
            label={t('auth.identifier')}
            value={form.identifier}
            onChange={(e) => setForm({ ...form, identifier: e.target.value })}
            autoComplete="username"
            placeholder="nom@exemple.com / 2376XXXXXXXX"
            required
          />
          <div className="kars-password">
            <TextInput
              label={t('auth.password')}
              type={showPassword ? 'text' : 'password'}
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              autoComplete={isSignup ? 'new-password' : 'current-password'}
              minLength={isSignup ? 8 : undefined}
              hint={isSignup ? t('auth.password_hint') : undefined}
              required
            />
            <button
              type="button"
              className="kars-icon-btn kars-password-toggle"
              onClick={() => setShowPassword((v) => !v)}
              aria-label={showPassword ? t('auth.hide_password') : t('auth.show_password')}
              aria-pressed={showPassword}
            >
              {showPassword ? <EyeOff size={18} aria-hidden="true" /> : <Eye size={18} aria-hidden="true" />}
            </button>
          </div>
          {isSignup && (
            <SelectInput
              label={t('auth.language')}
              value={form.language}
              onChange={(e) => setForm({ ...form, language: e.target.value })}
            >
              <option value="fr">Français</option>
              <option value="en">English</option>
            </SelectInput>
          )}
          {/* Account mode: chosen once, here, never again on the profile (UI audit §2). */}
          {isSignup && (
            <fieldset className="kars-signup-mode">
              <legend>{t('auth.account_mode')}</legend>
              <div className="kars-mode" role="radiogroup" aria-label={t('auth.account_mode')}>
                <label className="kars-mode-choice">
                  <input type="radio" name="signup-mode" checked={form.account_mode === 'PERSONNEL'} onChange={() => setForm({ ...form, account_mode: 'PERSONNEL' })} />
                  <span><strong>{t('auth.mode_personal')}</strong><span>{t('auth.mode_personal_hint')}</span></span>
                </label>
                <label className="kars-mode-choice">
                  <input type="radio" name="signup-mode" checked={form.account_mode === 'PUBLIC'} onChange={() => setForm({ ...form, account_mode: 'PUBLIC' })} />
                  <span><strong>{t('auth.mode_public')}</strong><span>{t('auth.mode_public_hint')}</span></span>
                </label>
              </div>
              <p className="kars-muted kars-hint">{t('auth.mode_exact')}</p>
            </fieldset>
          )}
          <button type="submit" className="lux-btn lux-btn-primary" disabled={pending}>
            {pending ? <Loader2 size={18} className="spin" aria-hidden="true" /> : null}
            {pending ? t('common.please_wait') : (isSignup ? t('auth.signup_btn') : t('auth.login_btn'))}
          </button>
        </form>
      </div>
    </div>
  );
}
