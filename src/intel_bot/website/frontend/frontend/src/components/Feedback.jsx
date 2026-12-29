import { AlertTriangle, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';

export function Spinner({ full, label }) {
  const { t } = useTranslation();
  return (
    <div className={`kars-spinner ${full ? 'kars-spinner--full' : ''}`} role="status" aria-live="polite">
      <Loader2 size={22} className="spin" aria-hidden="true" />
      <span>{label || t('common.loading')}</span>
    </div>
  );
}

export function Skeleton({ className }) {
  return <div className={`kars-skeleton ${className || ''}`} aria-hidden="true" />;
}

export function EmptyState({ icon, title, description, action }) {
  return (
    <div className="kars-empty">
      {icon && <div className="kars-empty-icon" aria-hidden="true">{icon}</div>}
      <h3 className="serif">{title}</h3>
      {description && <p>{description}</p>}
      {action && <div className="kars-empty-action">{action}</div>}
    </div>
  );
}

export function ErrorState({ message, onRetry }) {
  const { t } = useTranslation();
  return (
    <div className="kars-error-state" role="alert">
      <AlertTriangle size={22} aria-hidden="true" />
      <p>{message || t('common.error_generic')}</p>
      {onRetry && (
        <button type="button" className="lux-btn" onClick={onRetry}>
          {t('common.retry')}
        </button>
      )}
    </div>
  );
}
