import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useAccess, useFleet, useRefresh } from '../api/hooks.js';
import { Meter, Stack } from '../components/charts.jsx';
import { closeModal, confirm, ModalHead, openMenu, openModal, toast } from '../components/overlay.jsx';
import { Button, Card, Empty, Failed, Kpi, Note, PageSkeleton, Select, Tile } from '../components/ui.jsx';
import { notAllowed } from '../lib/access.js';
import { age, money, symbol, plural, sum } from '../lib/format.js';
import { view } from '../lib/store.js';
import { ClusterTable } from './clusters.jsx';

export function Subscriptions() {
  const navigate = useNavigate();
  const access = useAccess();
  const fleet = useFleet();
  const refresh = useRefresh();
  if (fleet.error && !fleet.data) return <Failed error={fleet.error} retry={fleet.refetch} />;
  if (!fleet.data) return <PageSkeleton />;
  const { tenants, clusters, subscriptions } = fleet.data;
  const spend = sum(subscriptions.map(s => s.spend || 0));
  const budget = sum(subscriptions.map(s => s.budget || 0));
  const production = clusters.filter(c => c.environment === 'prod').length;
  const manage = s => {
    view.set({ scope: { sub: s.id } });
    navigate('/access');
  };
  const denied = !access.platform('onboard') && notAllowed('onboard');
  const remove = s =>
    confirm({ title: `Remove ${s.name}?`, danger: true, action: 'Remove', body: <p>The subscription and the grants on it are removed from the console. Nothing changes in Azure.</p>, run: async () => { await api.delete(`/subscriptions/${s.id}`); toast('ok', `${s.name} removed`, true); refresh(); } });
  const more = (e, s, inside) =>
    openMenu(e.currentTarget, [
      { icon: 'plus', label: 'Onboard clusters here', deny: denied, run: () => navigate('/onboard', { state: { subscription: s.id } }) },
      { icon: 'edit', label: 'Edit', deny: denied, run: () => edit(s) },
      '-', { icon: 'trash', label: 'Remove', danger: true, deny: denied || (inside.length > 0 && 'Disconnect the clusters in this subscription first.'), run: () => remove(s) },
    ]);
  return (
    <div className="page">
      <div className="head">
        <div><h1>Subscriptions and clusters</h1><p>Access and budget follow the subscription. Every cluster belongs to one.</p></div><span className="sp" />
        <Button icon="wallet" onClick={() => edit()} deny={denied}>Add subscription</Button>
        <Button icon="plus" className="pri" onClick={() => navigate('/onboard')} deny={denied}>Onboard clusters</Button>
      </div>
      <div className="stack">
        <div className="kpis">
          <Kpi label="Tenants" value={new Set(subscriptions.map(s => s.tenant)).size} detail="Organizations" icon="org" tint="vio" />
          <Kpi label="Subscriptions" value={subscriptions.length} detail="You can see" icon="wallet" />
          <Kpi label="Clusters" value={clusters.length} detail={plural(production, 'production cluster')} icon="cluster" tint="sky"><Stack parts={[[production, 'var(--vio)', 'production'], [clusters.length - production, 'var(--idle)', 'non-production']]} /></Kpi>
          {budget > 0 && <Kpi label="Spend this month" value={money(spend)} detail={`of ${money(budget)} budget`} icon="chart" tint="grn"><Stack parts={[[spend, 'var(--ok)', 'spent'], [Math.max(0, budget - spend), 'var(--zone2)', 'left']]} /></Kpi>}
        </div>
        {!subscriptions.length && <Empty title="No subscriptions yet" action={!denied && <Button icon="wallet" onClick={() => edit()}>Add subscription</Button>}>A subscription groups clusters, so that access and budget are managed together.</Empty>}
        {tenants.map(t => {
          const own = subscriptions.filter(s => s.tenant === t.id);
          return own.length > 0 && (
            <div className="stack" key={t.id}>
              <div className="row sech"><Tile icon="org" tint="vio" className="sm" /><div><h2>{t.name}</h2><div className="dim3">{['Tenant', t.domain].filter(Boolean).join(', ')}</div></div><span className="sp" /><span className="dim3">{plural(own.length, 'subscription')}, {plural(clusters.filter(c => own.some(s => s.id === c.subscription)).length, 'cluster')}</span></div>
              {own.map(s => {
                const inside = clusters.filter(c => c.subscription === s.id);
                return (
                  <Card key={s.id} title={s.name} sub={s.owner && `owned by ${s.owner}`} right={<div className="row nw"><Button icon="key" className="sm" onClick={() => manage(s)} deny={!access.platform('iam') && notAllowed('iam')}>Access</Button><Button icon="dots" className="ghost ic sm" onClick={e => more(e, s, inside)} aria-label={`More for ${s.name}`} aria-haspopup="menu" /></div>}>
                    <div className="subm"><div className="meta">{s.reference && <span className="mono">{s.reference}</span>}<span>Linked {age(s.addedAt)} ago</span></div>{s.budget > 0 && <div className="bud"><span className="dim3 nowrap">{money(s.spend || 0)} of {money(s.budget)}</span><Meter value={((s.spend || 0) / s.budget) * 100} /></div>}</div>
                    {inside.length ? <ClusterTable clusters={inside} /> : <Empty title="No clusters connected" action={!denied && <Button icon="plus" className="sm" onClick={() => navigate('/onboard', { state: { subscription: s.id } })}>Onboard clusters here</Button>}>Clusters you onboard into this subscription show up here.</Empty>}
                  </Card>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const edit = subscription => openModal(<SubscriptionDialog old={subscription} />, { label: subscription ? 'Edit subscription' : 'Add subscription' });

function SubscriptionDialog({ old }) {
  const tenants = useQuery({ queryKey: ['tenants'], queryFn: () => api.get('/tenants') });
  return (
    <>
      <ModalHead title={old ? 'Edit subscription' : 'Add subscription'} sub="Groups clusters for access and budget. It is kept in this console and changes nothing in Azure." />
      {tenants.data ? <SubscriptionForm old={old} tenants={tenants.data} /> : <div className="mb">{tenants.error && <Failed error={tenants.error} />}</div>}
    </>
  );
}

function SubscriptionForm({ old, tenants }) {
  const refresh = useRefresh();
  const [s, setS] = useState({ name: old?.name || '', tenant: old?.tenant || tenants[0]?.id || '', newTenant: tenants.length ? '' : 'My organization', reference: old?.reference || '', owner: old?.owner || '', budget: old?.budget ?? '' });
  const [state, setState] = useState({});
  const set = change => setS({ ...s, ...change });
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    const body = { ...s, budget: s.budget === '' ? null : Number(s.budget) };
    try {
      await (old ? api.post(`/subscriptions/${old.id}`, body) : api.post('/subscriptions', body));
      closeModal();
      toast('ok', old ? `${s.name} saved` : `${s.name} added`, true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <div className="mb">
        <label className="f">Name<input className="in" value={s.name} onChange={e => set({ name: e.target.value })} required maxLength="200" placeholder="Retail production" autoFocus /></label>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          {tenants.length > 0 && <label className="f">Tenant<Select value={s.tenant} onChange={tenant => set({ tenant })} label="Tenant" options={[...tenants.map(t => [t.id, t.name]), ['', 'New tenant']]} /></label>}
          {!s.tenant && <label className="f">Name of the tenant<input className="in" value={s.newTenant} onChange={e => set({ newTenant: e.target.value })} required maxLength="200" /></label>}
          <label className="f">Subscription ID, optional<input className="in mono" value={s.reference} onChange={e => set({ reference: e.target.value })} maxLength="100" placeholder="From the Azure portal" spellCheck="false" /></label>
          <label className="f">Owner, optional<input className="in" value={s.owner} onChange={e => set({ owner: e.target.value })} maxLength="200" placeholder="A person or team" /></label>
          <label className="f">Monthly budget in {symbol()}, optional<input className="in" type="number" min="0" max="1000000000" step="1" value={s.budget} onChange={e => set({ budget: e.target.value })} /></label>
        </div>
        {state.error && <div role="alert"><Note tone="bad">{state.error}</Note></div>}
      </div>
      <div className="mf"><Button onClick={closeModal}>Cancel</Button><button type="submit" className="btn pri" disabled={state.busy}>{old ? 'Save' : 'Add subscription'}</button></div>
    </form>
  );
}
