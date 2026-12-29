import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const QUESTIONS = Array.from({ length: 10 }, (_, i) => i + 1);

/** FAQ accordion: each question is a button (aria-expanded / aria-controls). */
export default function FAQ() {
  const { t } = useTranslation();
  const [open, setOpen] = useState(0);

  return (
    <div className="lux-container kars-page kars-page--narrow">
      <header className="kars-page-head">
        <div>
          <h1 className="serif kars-title kars-title--page">{t('faq.title')}</h1>
          <p className="kars-muted">{t('faq.subtitle')}</p>
        </div>
      </header>
      <div className="kars-faq">
        {QUESTIONS.map((n, index) => {
          const isOpen = open === index;
          return (
            <div key={n} className={`kars-faq-item ${isOpen ? 'open' : ''}`}>
              <h2 className="kars-faq-q">
                <button
                  type="button"
                  className="kars-faq-btn"
                  aria-expanded={isOpen}
                  aria-controls={`faq-panel-${n}`}
                  id={`faq-btn-${n}`}
                  onClick={() => setOpen(isOpen ? -1 : index)}
                >
                  <span>{t(`faq.q${n}`)}</span>
                  <ChevronDown size={20} aria-hidden="true" className="kars-faq-chevron" />
                </button>
              </h2>
              <div id={`faq-panel-${n}`} role="region" aria-labelledby={`faq-btn-${n}`} className="kars-faq-a" hidden={!isOpen}>
                <p>{t(`faq.a${n}`)}</p>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
