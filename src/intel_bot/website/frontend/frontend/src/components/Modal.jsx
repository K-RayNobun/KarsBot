import { useEffect, useId, useRef } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';

/**
 * Accessible dialog: role="dialog" aria-modal, initial focus, Escape closes,
 * focus returns to the trigger element, Tab is trapped inside.
 */
/** `sheet`: the same dialog, docked at the bottom of a phone (a drawer under the thumb). */
export default function Modal({ open, onClose, title, children, footer, wide, sheet = false }) {
  const panelRef = useRef(null);
  const closeRef = useRef(null);
  const triggerRef = useRef(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const titleId = useId();
  const { t } = useTranslation();

  useEffect(() => {
    if (!open) return undefined;
    triggerRef.current = document.activeElement;
    const panel = panelRef.current;
    if (panel) {
      const focusable = panel.querySelector('[data-autofocus]');
      (focusable || closeRef.current || panel).focus();
    }
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current?.();
      } else if (e.key === 'Tab' && panelRef.current) {
        const items = panelRef.current.querySelectorAll(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
        );
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    const { overflow } = document.body.style;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      const trigger = triggerRef.current;
      if (trigger && typeof trigger.focus === 'function') trigger.focus();
    };
  }, [open]);

  if (!open) return null;

  return createPortal(
    <div
      className="kars-modal-backdrop"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={panelRef}
        className={`kars-modal ${wide ? 'kars-modal--wide' : ''} ${sheet ? 'kars-modal--sheet' : ''}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
      >
        <div className="kars-modal-head">
          <h2 id={titleId} className="serif kars-modal-title">{title}</h2>
          <button ref={closeRef} type="button" className="kars-icon-btn" onClick={onClose} aria-label={t('common.close')} data-autofocus>
            <X size={20} />
          </button>
        </div>
        <div className="kars-modal-body">{children}</div>
        {footer && <div className="kars-modal-foot">{footer}</div>}
      </div>
    </div>,
    document.body
  );
}
