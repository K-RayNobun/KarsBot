import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { useAsync } from '../../lib/hooks';
import { useAuth } from '../../lib/auth.jsx';
import { tierLabel } from '../../lib/format';
import { CheckBox, SelectInput, TextInput } from '../FormFields';

/** Profile (PATCH /me): name, language, data sharing consent, display preferences. */
export default function ProfileForm({ colorMode, setColorMode, uiMode, setUiMode }) {
  const { t, i18n } = useTranslation();
  const { user, setUser } = useAuth();
  const [form, setForm] = useState({
    full_name: user?.full_name || '',
    language: user?.language || (i18n.language.startsWith('en') ? 'en' : 'fr'),
    share_consent: Boolean(user?.share_consent),
  });
  const { run, pending } = useAsync();

  const submit = async (e) => {
    e.preventDefault();
    const { ok, data } = await run(() => api.patch('/me', {
      full_name: form.full_name.trim() || null,
      language: form.language,
      share_consent: form.share_consent,
    }));
    if (ok) {
      const updated = data.data;
      setUser(updated);
      const lang = updated.language || 'fr';
      // Same trace as the navbar toggle, so the choice survives a reload.
      localStorage.setItem('language', lang);
      i18n.changeLanguage(lang);
      toast.success(t('profile.saved'));
    }
  };

  return (
    <section className="lux-card kars-section" aria-labelledby="profile-title">
      <h2 id="profile-title" className="chars-title">{t('profile.title')}</h2>
      <p className="kars-muted">{user?.identifier}{user?.tier ? ` · ${tierLabel(user.tier)}` : ''}</p>
      <form className="kars-form" onSubmit={submit}>
        <TextInput label={t('auth.full_name')} value={form.full_name} onChange={(e) => setForm({ ...form, full_name: e.target.value })} maxLength={80} autoComplete="name" />
        <SelectInput label={t('auth.language')} value={form.language} onChange={(e) => setForm({ ...form, language: e.target.value })}>
          <option value="fr">Français</option>
          <option value="en">English</option>
        </SelectInput>
        <CheckBox label={t('profile.share_consent')} hint={t('profile.share_hint')} checked={form.share_consent} onChange={(e) => setForm({ ...form, share_consent: e.target.checked })} />
        <button type="submit" className="lux-btn lux-btn-primary" disabled={pending}>{pending ? t('common.saving') : t('common.save')}</button>
      </form>

      <h3 className="kars-subtitle">{t('profile.display')}</h3>
      <div className="kars-row">
        <div className="toggle-pill" role="group" aria-label={t('profile.theme')}>
          <button type="button" className={`toggle-item ${colorMode === 'dark' ? 'active' : ''}`} aria-pressed={colorMode === 'dark'} onClick={() => setColorMode('dark')}>{t('profile.theme_dark')}</button>
          <button type="button" className={`toggle-item ${colorMode === 'light' ? 'active' : ''}`} aria-pressed={colorMode === 'light'} onClick={() => setColorMode('light')}>{t('profile.theme_light')}</button>
        </div>
        <div className="toggle-pill" role="group" aria-label={t('profile.ui_mode')}>
          <button type="button" className={`toggle-item ${uiMode === 'premium' ? 'active' : ''}`} aria-pressed={uiMode === 'premium'} onClick={() => setUiMode('premium')}>{t('profile.ui_premium')}</button>
          <button type="button" className={`toggle-item ${uiMode === 'standard' ? 'active' : ''}`} aria-pressed={uiMode === 'standard'} onClick={() => setUiMode('standard')}>{t('profile.ui_standard')}</button>
        </div>
      </div>
    </section>
  );
}
