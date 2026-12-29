import { useState } from 'react';
import { Link } from 'react-router-dom';
import { CheckCircle2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { api } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { SelectInput, TextArea } from '../components/FormFields';

const TOPICS = ['personalize', 'remark', 'sourcing', 'report'];

/** Contact / feedback form (`POST /feedback`). */
export default function Contact() {
  const { t } = useTranslation();
  const [form, setForm] = useState({ topic: 'personalize', message: '' });
  const [sent, setSent] = useState(false);
  const { run, pending } = useAsync();

  const submit = async (e) => {
    e.preventDefault();
    const { ok } = await run(() => api.post('/feedback', { subject: t(`contact.opt_${form.topic}`), message: form.message.trim() }));
    if (ok) setSent(true);
  };

  return (
    <div className="lux-container kars-page kars-page--narrow">
      {sent ? (
        <div className="kars-state kars-state--ok" role="status">
          <CheckCircle2 size={48} aria-hidden="true" />
          <h1 className="serif kars-title">{t('contact.success_title')}</h1>
          <p>{t('contact.success_desc')}</p>
          <Link to="/" className="lux-btn lux-btn-primary">{t('common.back_home')}</Link>
        </div>
      ) : (
        <>
          <header className="kars-page-head">
            <div>
              <h1 className="serif kars-title kars-title--page">{t('contact.title')}</h1>
              <p className="kars-muted">{t('contact.subtitle')}</p>
            </div>
          </header>
          <form className="lux-card kars-form kars-form--pad" onSubmit={submit}>
            <SelectInput label={t('contact.topic')} value={form.topic} onChange={(e) => setForm({ ...form, topic: e.target.value })}>
              {TOPICS.map((k) => <option key={k} value={k}>{t(`contact.opt_${k}`)}</option>)}
            </SelectInput>
            <TextArea label={t('contact.message_label')} placeholder={t('contact.message_placeholder')} rows={6} maxLength={5000} required minLength={5} value={form.message} onChange={(e) => setForm({ ...form, message: e.target.value })} />
            <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || form.message.trim().length < 5}>
              {pending ? t('common.sending') : t('contact.send_btn')}
            </button>
          </form>
          <div className="kars-contact-info">
            <div className="lux-card kars-section">
              <h2 className="chars-title">{t('contact.hotline')}</h2>
              <p><a href="tel:+237655395923">+237 655 39 59 23</a></p>
            </div>
            <div className="lux-card kars-section">
              <h2 className="chars-title">{t('contact.email_title')}</h2>
              <p><a href="mailto:concierge@karcenter.com">concierge@karcenter.com</a></p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
