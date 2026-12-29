import { useId } from 'react';
import { useTranslation } from 'react-i18next';

/** Label + control wrapper: guarantees every input has a <label htmlFor>. */
export function Field({ id, label, hint, error, children, className = '', optional }) {
  const { t } = useTranslation();
  return (
    <div className={`kars-field ${className}`}>
      <label htmlFor={id} className="kars-label">
        {label}
        {optional && <span className="kars-optional"> — {t('common.optional')}</span>}
      </label>
      {children}
      {error ? (
        <p className="kars-field-error" role="alert">{error}</p>
      ) : hint ? (
        <p className="kars-hint">{hint}</p>
      ) : null}
    </div>
  );
}

function useAutoId(id) {
  const generated = useId();
  return id || `f-${generated}`;
}

export function TextInput({ id, label, hint, error, className, ...props }) {
  const autoId = useAutoId(id);
  return (
    <Field id={autoId} label={label} hint={hint} error={error} className={className}>
      <input id={autoId} className={`kars-input ${error ? 'is-invalid' : ''}`} {...props} />
    </Field>
  );
}

export function NumberInput({ id, label, hint, error, className, ...props }) {
  const autoId = useAutoId(id);
  return (
    <Field id={autoId} label={label} hint={hint} error={error} className={className}>
      <input id={autoId} type="number" inputMode="numeric" className={`kars-input ${error ? 'is-invalid' : ''}`} {...props} />
    </Field>
  );
}

export function TextArea({ id, label, hint, error, className, ...props }) {
  const autoId = useAutoId(id);
  return (
    <Field id={autoId} label={label} hint={hint} error={error} className={className}>
      <textarea id={autoId} className={`kars-input kars-textarea ${error ? 'is-invalid' : ''}`} {...props} />
    </Field>
  );
}

export function SelectInput({ id, label, hint, error, className, children, ...props }) {
  const autoId = useAutoId(id);
  return (
    <Field id={autoId} label={label} hint={hint} error={error} className={className}>
      <select id={autoId} className={`kars-input kars-select ${error ? 'is-invalid' : ''}`} {...props}>
        {children}
      </select>
    </Field>
  );
}

export function CheckBox({ id, label, hint, className, ...props }) {
  const autoId = useAutoId(id);
  return (
    <div className={`kars-check ${className || ''}`}>
      <input id={autoId} type="checkbox" className="kars-check-input" {...props} />
      <label htmlFor={autoId} className="kars-check-label">
        {label}
        {hint && <span className="kars-hint">{hint}</span>}
      </label>
    </div>
  );
}
