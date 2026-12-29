import { useTranslation } from 'react-i18next';
import Modal from './Modal';

/** Confirmation dialog for a destructive action (replaces window.confirm). */
export default function ConfirmModal({ open, onClose, onConfirm, title, message, confirmLabel, pending, danger }) {
  const { t } = useTranslation();
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      footer={(
        <>
          <button type="button" className="lux-btn" onClick={onClose}>{t('common.cancel')}</button>
          <button type="button" className={`lux-btn ${danger ? 'lux-btn--danger' : 'lux-btn-primary'}`} onClick={onConfirm} disabled={pending} data-autofocus>
            {pending ? t('common.please_wait') : confirmLabel || t('common.confirm')}
          </button>
        </>
      )}
    >
      <p>{message}</p>
    </Modal>
  );
}
