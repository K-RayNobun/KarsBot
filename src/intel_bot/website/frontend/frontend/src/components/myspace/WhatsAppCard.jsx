import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api, notifyRefresh } from '../../lib/api';
import { useApi, useAsync, useTiers } from '../../lib/hooks';
import { useAuth } from '../../lib/auth.jsx';
import { formatDate, statusLabel } from '../../lib/format';
import GroupSelector, { DEFAULT_MAX_GROUPS } from '../GroupSelector';
import BroadcastForm from '../BroadcastForm';
import ConfirmModal from '../ConfirmModal';

/** My WhatsApp session: live status, link/unlink, group selection (≤ 5), broadcast. */
export default function WhatsAppCard({ onStatus }) {
  const { t } = useTranslation();
  const { user, refreshUser } = useAuth();
  const { tier } = useTiers();
  const [selected, setSelected] = useState(null);
  const [confirmUnlink, setConfirmUnlink] = useState(false);
  const { run, pending } = useAsync();

  const live = useApi(() => api.get('/whatsapp/status', { silent: true }).then((r) => r.data), [user?.wa_status]);
  const connected = live.data?.status === 'CONNECTED' || live.data?.connected;
  const groups = useApi(() => api.get('/whatsapp/groups', { silent: true }).then((r) => r.data.groups || []), [connected]);

  useEffect(() => {
    if (live.data) onStatus?.(live.data);
  }, [live.data]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (groups.data && selected === null) setSelected(groups.data.filter((g) => g.selected).map((g) => g.id));
  }, [groups.data]); // eslint-disable-line react-hooks/exhaustive-deps

  const unlink = async () => {
    const { ok } = await run(() => api.post('/whatsapp/unlink'));
    if (ok) {
      toast.success(t('wa.unlinked'));
      setConfirmUnlink(false);
      setSelected(null);
      await refreshUser();
      live.reload();
      groups.reload();
      notifyRefresh('all');
    }
  };

  const saveGroups = async () => {
    const { ok } = await run(() => api.put('/whatsapp/groups', { groupIds: selected }));
    if (ok) {
      toast.success(t('groups.saved'));
      groups.reload();
      setSelected(null);
    }
  };

  const max = tier?.groupeDynamic ? Infinity : DEFAULT_MAX_GROUPS;
  const selectedGroups = (groups.data || []).filter((g) => (selected || []).includes(g.id));
  const list = groups.data || [];

  return (
    <section className="lux-card kars-section" aria-labelledby="wa-title">
      <h2 id="wa-title" className="chars-title">{t('wa.title')}</h2>
      <div className="kars-row kars-row--between">
        <span className={`kars-pill ${connected ? 'kars-pill--ok' : live.data?.status === 'RECONNECTING' || live.data?.status === 'WAITING_FOR_SCAN' ? 'kars-pill--warn' : 'kars-pill--ko'}`} role="status">
          <span className="kars-dot" aria-hidden="true" />
          {live.loading && !live.data ? t('common.loading') : statusLabel(live.data?.status || 'NOT_LINKED')}
        </span>
        {live.data?.lastSeen && <span className="kars-muted">{t('wa.last_seen', { date: formatDate(live.data.lastSeen) })}</span>}
      </div>
      {live.error && <p className="kars-inline-error">{live.error.message}</p>}

      {connected ? (
        <>
          <div className="kars-detail-section">
            <GroupSelector groups={list} loading={groups.loading && selected === null} error={groups.error} selected={selected || []} onChange={setSelected} max={max} onRetry={() => { setSelected(null); groups.reload(); }} />
            <div className="kars-row kars-row--end">
              <button type="button" className="lux-btn lux-btn--sm" onClick={saveGroups} disabled={pending || selected === null}>{t('wa.save_groups')}</button>
              <button type="button" className="lux-btn lux-btn--sm lux-btn--danger" onClick={() => setConfirmUnlink(true)}>{t('wa.unlink')}</button>
            </div>
          </div>
          <div className="kars-detail-section">
            <h3 className="kars-subtitle">{t('broadcast.title')}</h3>
            <BroadcastForm groups={selectedGroups} />
          </div>
        </>
      ) : (
        <div className="kars-row kars-row--between">
          <p className="kars-muted">{t('wa.not_connected')}</p>
          <Link to="/onboarding/sync" className="lux-btn lux-btn-primary lux-btn--sm">{t('wa.link')}</Link>
        </div>
      )}

      <ConfirmModal
        open={confirmUnlink}
        onClose={() => setConfirmUnlink(false)}
        onConfirm={unlink}
        pending={pending}
        danger
        title={t('wa.unlink')}
        message={t('wa.unlink_confirm')}
        confirmLabel={t('wa.unlink')}
      />
    </section>
  );
}
