import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import toast from 'react-hot-toast';
import { api } from '../lib/api';
import { useApi, useAsync, useTiers } from '../lib/hooks';
import GroupSelector, { DEFAULT_MAX_GROUPS } from '../components/GroupSelector';
import { EmptyState } from '../components/Feedback';

async function load() {
  const [g, s] = await Promise.all([
    api.get('/whatsapp/groups', { silent: true }),
    api.get('/whatsapp/status', { silent: true }).catch(() => ({ data: { status: 'NOT_LINKED' } })),
  ]);
  return { list: g.data.groups || [], wa: s.data.status };
}

/** Choose the WhatsApp groups Kars monitors (PUT /whatsapp/groups), then go home. */
export default function OnboardingGroups() {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const { tier } = useTiers();
  const [selected, setSelected] = useState(null); // null = not initialised yet
  const [waStatus, setWaStatus] = useState(null);
  const { data, loading, error, reload } = useApi(load, []);
  const { run, pending } = useAsync();

  useEffect(() => {
    if (data && selected === null) {
      setWaStatus(data.wa);
      setSelected(data.list.filter((x) => x.selected).map((x) => x.id));
    }
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps

  const save = async () => {
    const { ok } = await run(() => api.put('/whatsapp/groups', { groupIds: selected }));
    if (ok) {
      toast.success(t('groups.saved'));
      navigate('/hub');
    }
  };

  const retry = () => {
    setSelected(null);
    reload();
  };

  const max = tier?.groupeDynamic ? Infinity : DEFAULT_MAX_GROUPS;
  const list = data?.list || [];

  return (
    <div className="onboarding-screen onboarding-screen--wide">
      <div className="welcome-card kars-groups-card">
        <h2 className="serif kars-title kars-title--sm">{t('groups.title')}</h2>
        <p className="kars-muted">{t('groups.subtitle')}</p>

        {!loading && !error && waStatus && waStatus !== 'CONNECTED' && (
          <EmptyState
            title={t('groups.not_connected')}
            description={t('groups.not_connected_hint')}
            action={<Link to="/onboarding/sync" className="lux-btn lux-btn-primary">{t('sync.title')}</Link>}
          />
        )}

        <GroupSelector
          groups={list}
          loading={loading && selected === null}
          error={error}
          selected={selected || []}
          onChange={setSelected}
          max={max}
          onRetry={retry}
        />

        <div className="kars-row kars-row--end">
          <button type="button" className="lux-btn" onClick={() => navigate('/hub')}>{t('groups.skip')}</button>
          <button type="button" className="lux-btn lux-btn-primary" onClick={save} disabled={pending || selected === null}>
            {pending ? t('common.saving') : t('groups.finish', { count: (selected || []).length })}
          </button>
        </div>
      </div>
    </div>
  );
}
