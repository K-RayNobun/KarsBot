import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

const UndoContext = createContext(null);
/** The undo banner lives 5 seconds (brief §2.4). */
export const UNDO_MS = 5000;

/**
 * "Do first, undo for 5 seconds": a sensitive action runs at once, the banner
 * lets the member cancel it without a blocking dialog.
 */
export function UndoProvider({ children }) {
  const { t } = useTranslation();
  const [bar, setBar] = useState(null); // { message, undo }
  const timer = useRef(null);
  const current = useRef(null);

  const dismiss = useCallback(() => {
    clearTimeout(timer.current);
    current.current = null;
    setBar(null);
  }, []);

  const offer = useCallback((message, undo) => {
    clearTimeout(timer.current);
    current.current = undo || null;
    setBar({ message, key: Date.now() });
    timer.current = setTimeout(dismiss, UNDO_MS);
  }, [dismiss]);

  const cancel = useCallback(() => {
    const undo = current.current;
    dismiss();
    if (undo) Promise.resolve(undo()).catch(() => {});
  }, [dismiss]);

  return (
    <UndoContext.Provider value={{ offer }}>
      {children}
      {bar && (
        <div className="kars-undo" role="status" aria-live="polite" key={bar.key}>
          <span className="kars-undo-msg">{bar.message}</span>
          <button type="button" className="kars-undo-btn" onClick={cancel} data-autofocus>
            {t('common.cancel')}
          </button>
        </div>
      )}
    </UndoContext.Provider>
  );
}

export function useUndo() {
  return useContext(UndoContext) || { offer: () => {} };
}
