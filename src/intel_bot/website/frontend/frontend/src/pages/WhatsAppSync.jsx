import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, RefreshCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, errorMessage } from '../lib/api';
import { useAsync } from '../lib/hooks';
import { statusLabel } from '../lib/format';
import { Spinner } from '../components/Feedback';
import { TextInput } from '../components/FormFields';

const POLL_MS = 3000;
const STEPS = ['sync.step1', 'sync.step2', 'sync.step3'];

/**
 * WhatsApp linking (replaces the old Baileys QR flow):
 *   code  -> POST /whatsapp/link { phone }   then GET /whatsapp/status every 3s
 *   qr    -> POST /whatsapp/link/qr { phone } then the status gives the QR data URL
 */
export default function WhatsAppSync() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [phone, setPhone] = useState('');
  const [mode, setMode] = useState('code'); // code | qr
  const [session, setSession] = useState(null); // { sessionJid, pairingCode }
  const [status, setStatus] = useState(null); // last /whatsapp/status payload
  const [linking, setLinking] = useState(false); // polling in progress
  const [pollTick, setPollTick] = useState(0);
  const [problem, setProblem] = useState(null); // { code, message }
  const { run, pending } = useAsync();
  const autoNav = useRef(null);
  const lastAction = useRef('code');

  const stopPolling = useCallback(() => setLinking(false), []);

  // Initial state: already linked, or a link in progress that we resume.
  useEffect(() => {
    let active = true;
    api.get('/whatsapp/status', { silent: true })
      .then((res) => {
        if (!active) return;
        const s = res.data || {};
        setStatus(s);
        if (s.status === 'CONNECTED' || s.connected) setSession({ sessionJid: s.sessionJid });
        if (s.status === 'WAITING_FOR_SCAN' || s.status === 'RECONNECTING') {
          setSession({ sessionJid: s.sessionJid });
          setLinking(true);
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  // Poll while linking.
  useEffect(() => {
    if (!linking) return undefined;
    let active = true;
    let timer = null;
    const poll = async () => {
      try {
        const res = await api.get('/whatsapp/status', { silent: true });
        if (!active) return;
        const s = res.data || {};
        setStatus(s);
        if (s.status === 'CONNECTED' || s.connected) {
          setLinking(false);
          toast.success(t('sync.connected_toast'));
          autoNav.current = setTimeout(() => navigate('/onboarding/groups'), 1500);
          return;
        }
        setProblem(null);
      } catch (err) {
        if (!active) return;
        const code = err.response?.status;
        if (code === 502) {
          setLinking(false);
          setProblem({ code, message: errorMessage(err, t('sync.adapter_down')) });
          return;
        }
      }
      timer = setTimeout(poll, POLL_MS);
    };
    timer = setTimeout(poll, 0);
    return () => {
      active = false;
      clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linking, pollTick]);

  useEffect(() => () => clearTimeout(autoNav.current), []);

  const requestCode = async (e) => {
    e?.preventDefault();
    lastAction.current = 'code';
    setProblem(null);
    const { ok, data, error } = await run(() => api.post('/whatsapp/link', { phone: phone.trim() }, { silent: true }));
    if (ok) {
      setSession({ sessionJid: data.sessionJid, pairingCode: data.pairingCode });
      setStatus({ status: data.status, pairingCode: data.pairingCode, qr: null });
      setMode('code');
      setLinking(true);
      setPollTick((x) => x + 1);
      return;
    }
    const code = error?.response?.status;
    setProblem({ code, message: errorMessage(error, t('sync.link_failed')) });
  };

  const requestQr = async () => {
    lastAction.current = 'qr';
    setProblem(null);
    const { ok, error } = await run(() => api.post('/whatsapp/link/qr', { phone: phone.trim() }, { silent: true }));
    if (ok) {
      setMode('qr');
      setStatus({ status: 'WAITING_FOR_SCAN', qr: null });
      setLinking(true);
      setPollTick((x) => x + 1);
      return;
    }
    setProblem({ code: error?.response?.status, message: errorMessage(error, t('sync.link_failed')) });
  };

  const retry = () => {
    setProblem(null);
    if (session?.sessionJid) {
      setPollTick((x) => x + 1);
      setLinking(true);
    } else if (lastAction.current === 'qr') {
      requestQr();
    } else {
      requestCode();
    }
  };

  const isConnected = status?.status === 'CONNECTED' || status?.connected;
  const currentStatus = status?.status;
  const pairingCode = status?.pairingCode ?? session?.pairingCode ?? null;
  const qr = status?.qr || null;

  return (
    <div className="onboarding-screen">
      <div className="welcome-card kars-sync">
        <h2 className="serif kars-title kars-title--sm">{t('sync.title')}</h2>
        <p className="kars-muted">{t('sync.subtitle')}</p>

        <ol className="kars-steps" aria-label={t('sync.guide')}>
          {STEPS.map((k) => <li key={k}>{t(k)}</li>)}
        </ol>

        {isConnected ? (
          <div className="kars-state kars-state--ok" role="status">
            <CheckCircle2 size={40} aria-hidden="true" />
            <p>{t('sync.connected')}</p>
            <button type="button" className="lux-btn lux-btn-primary" onClick={() => navigate('/onboarding/groups')}>
              {t('sync.continue')} <ArrowRight size={16} aria-hidden="true" />
            </button>
          </div>
        ) : problem ? (
          <div className="kars-state kars-state--ko" role="alert">
            <AlertTriangle size={40} aria-hidden="true" />
            <p>
              {problem.code === 409 ? t('sync.already_linked') : problem.message}
            </p>
            <div className="kars-row">
              {problem.code === 502 && (
                <button type="button" className="lux-btn" onClick={retry}>
                  <RefreshCw size={16} aria-hidden="true" /> {t('common.retry')}
                </button>
              )}
              <button type="button" className="lux-btn lux-btn-primary" onClick={() => { setProblem(null); setLinking(false); }}>
                {t('sync.start_over')}
              </button>
            </div>
          </div>
        ) : (
          <>
            <form className="kars-form kars-form--inline" onSubmit={requestCode}>
              <TextInput
                label={t('sync.phone')}
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="2376XXXXXXXX"
                inputMode="tel"
                autoComplete="tel"
                hint={t('sync.phone_hint')}
                required
              />
              <button type="submit" className="lux-btn lux-btn-primary" disabled={pending || phone.trim().length < 8}>
                {pending ? <Loader2 size={18} className="spin" aria-hidden="true" /> : null}
                {pending ? t('common.please_wait') : t('sync.get_code')}
              </button>
            </form>

            {linking && (
              <div className="kars-pairing" aria-live="polite">
                <div className="kars-pairing-head">
                  <span className={`kars-pill ${currentStatus === 'RECONNECTING' ? 'kars-pill--warn' : 'kars-pill--info'}`}>
                    {statusLabel(currentStatus)}
                  </span>
                </div>

                {mode === 'qr' ? (
                  <div className="kars-qr">
                    {qr ? (
                      <img src={qr} alt={t('sync.qr_alt')} width="220" height="220" />
                    ) : (
                      <Spinner label={t('sync.qr_generating')} />
                    )}
                  </div>
                ) : (
                  <div className="kars-code">
                    {pairingCode ? (
                      <p className="kars-code-value" aria-label={`${t('sync.code_label')} ${pairingCode}`}>{pairingCode}</p>
                    ) : (
                      <Spinner label={t('sync.code_pending')} />
                    )}
                    <p className="kars-hint">{t('sync.code_hint')}</p>
                  </div>
                )}

                {currentStatus === 'RECONNECTING' && <p className="kars-hint">{t('sync.reconnecting')}</p>}
                <button type="button" className="lux-btn lux-btn--sm" onClick={stopPolling}>
                  {t('common.cancel')}
                </button>
              </div>
            )}

            {(!linking || mode === 'code') && (
              <button type="button" className="kars-link-btn" onClick={requestQr} disabled={pending || !session?.sessionJid && phone.trim().length < 8}>
                {t('sync.use_qr')}
              </button>
            )}
          </>
        )}

        <Link to="/" className="kars-back">{t('sync.skip')}</Link>
      </div>
    </div>
  );
}
