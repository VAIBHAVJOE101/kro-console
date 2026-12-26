import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useAccess, useRefresh } from '../api/hooks.js';
import { Button, Empty, Facts, Failed, Note, PageSkeleton, Select, Status } from '../components/ui.jsx';
import { CertificateField, ProbeResult, TokenField, TokenHelp } from './connection.jsx';
import { ENVIRONMENTS, plural } from '../lib/format.js';

const NAMES = ['Source', 'Clusters', 'Access', 'Connect'];
const Pick = ({ on, title, sub, children, ...rest }) => <button type="button" className={`pick ${on ? 'on' : ''}`} aria-pressed={on} {...rest}><div className="sp"><b>{title}</b><span>{sub}</span></div>{children}</button>;
const slug = text => text.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 63).replace(/-+$/, '');
/** https://shop-dns-1a2b.hcp.centralindia.azmk8s.io gives shop. An IP address gives nothing useful. */
export const suggest = address => {
  const host = address.trim().replace(/^https?:\/\//, '').split(/[:/]/)[0];
  return /^[\d.]+$|^$|^\[/.test(host) ? '' : slug(host.split('.')[0].replace(/-dns-[a-z0-9]+$/, ''));
};

export function Onboard() {
  const access = useAccess();
  const allowed = access.platform('onboard');
  const sources = useQuery({ queryKey: ['onboarding'], queryFn: () => api.get('/onboarding'), enabled: allowed });
  if (!access.grants.length) return <PageSkeleton />;
  if (!allowed) return <div className="page"><Empty title="You do not have access to this page" action={<a className="btn" href="#/overview">Go to overview</a>}>Connecting clusters needs “Onboard clusters”. Ask a platform admin for a grant.</Empty></div>;
  if (sources.error) return <Failed error={sources.error} retry={sources.refetch} />;
  return sources.data ? <Wizard sources={sources.data} /> : <PageSkeleton />;
}

function Wizard({ sources }) {
  const navigate = useNavigate();
  const { state: start } = useLocation();
  const refresh = useRefresh();
  const { sample, contexts, subscriptions, groups, roles, tokens } = sources;
  const offered = roles.filter(r => r.id !== 'admin');
  const [step, setStep] = useState(0);
  const [w, setW] = useState({
    source: 'token', server: '', token: '', certificate: '', subscription: '', clusters: [], context: '', id: '', environment: 'dev', region: '', existing: (subscriptions.find(s => s.id === start?.subscription) || subscriptions[0])?.id || '', name: '', prometheus: '',
    group: groups[0] || '', role: offered.find(r => r.id === 'operator')?.id || offered[0]?.id,
  });
  const set = change => setW(old => ({ ...old, ...change }));
  const [state, setState] = useState({}); // {busy, error, probe, done}
  const real = w.source !== 'sample';
  const byToken = w.source === 'token';
  const chosen = sample.find(s => s.id === w.subscription);
  const problem = real
    ? byToken && !state.probe ? 'Test the connection first.' : !byToken && !w.context ? 'Choose a context.' : !/^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/.test(w.id) ? 'Give the cluster a name in lowercase letters, digits and dashes.' : !w.existing && !w.name.trim() ? 'Name the new subscription.' : ''
    : !chosen ? 'Choose a subscription.' : !w.clusters.length ? 'Choose at least one cluster.' : '';
  const role = roles.find(r => r.id === w.role);

  const way = byToken ? { server: w.server.trim(), token: w.token, certificate: w.certificate } : { context: w.context };
  const choose = context => {
    set({ context, id: slug(contexts.find(x => x.name === context).cluster || context) });
    test({ context });
  };
  // A changed address or token has not been tested, so the old result must go.
  const connection = change => {
    set(change);
    setState({});
  };
  const test = async what => {
    setState({ busy: 'test' });
    try {
      setState({ probe: await api.post('/onboarding/test', what) });
    } catch (e) {
      setState({ error: e.message });
    }
  };
  const connect = async () => {
    setStep(3);
    setState({ busy: 'connect' });
    try {
      const r = real
        ? await api.post('/onboarding/kubernetes', { ...way, id: w.id, environment: w.environment, region: w.region.trim() || null, subscription: w.existing || null, newSubscription: w.existing ? null : w.name.trim(), prometheusUrl: w.prometheus.trim() || null, group: w.group, role: w.role })
        : await api.post('/onboarding/sample', { subscription: w.subscription, clusters: w.clusters, group: w.group, role: w.role });
      set({ token: '' });
      setState({ done: r.clusters });
      refresh();
    } catch (e) {
      setState({ error: e.message });
    }
  };
  const steps = [
    <>
      <h2 style={{ marginBottom: '.75rem' }}>Where do the clusters live?</h2>
      <div className="grid g2">
        <Pick on={byToken} onClick={() => connection({ source: 'token' })} title="API server and token" sub="Connect any cluster with its address and a service account token." />
        {contexts.length > 0 && <Pick on={w.source === 'kubeconfig'} onClick={() => connection({ source: 'kubeconfig' })} title="Kubeconfig on the server" sub="Uses a context from the kubeconfig on the computer that runs the backend."><span className="pill info">{plural(contexts.length, 'context')}</span></Pick>}
        {sample.length > 0 && <Pick on={!real} onClick={() => connection({ source: 'sample' })} title="A sample subscription" sub="Built-in example clusters, to try the console without a cluster." />}
      </div>
    </>,
    real ? (
      <>
        {byToken ? (
          <>
            <h2 style={{ marginBottom: '.75rem' }}>How does the console reach the cluster?</h2>
            {!tokens && <Note tone="warn">Tokens cannot be stored yet. Ask an administrator to set <span className="mono">KRO_ENCRYPTION_KEY</span> on the backend.</Note>}
            <label className="f wide">API server address<input className="in mono" type="url" value={w.server} onChange={e => connection({ server: e.target.value })} placeholder="https://my-cluster.hcp.centralindia.azmk8s.io:443" spellCheck="false" /></label>
            <TokenField value={w.token} onChange={token => connection({ token })} />
            <CertificateField value={w.certificate} onChange={certificate => connection({ certificate })} />
            <TokenHelp />
            <Button icon="net" onClick={() => { if (!w.id) set({ id: suggest(w.server) }); test(way); }} disabled={state.busy === 'test' || !w.server.trim() || !w.token.trim()}>{state.busy === 'test' ? 'Testing' : 'Test connection'}</Button>
          </>
        ) : (
          <>
            <h2 style={{ marginBottom: '.25rem' }}>Choose a kubeconfig context</h2>
            <p className="dim" style={{ marginBottom: '.75rem' }}>The backend connects with the credentials in that context. They stay on the server.</p>
            <div className="grid g2">{contexts.map(c => <Pick key={c.name} on={c.name === w.context} onClick={() => choose(c.name)} title={c.name} sub={<span className="mono">{c.server}</span>} />)}</div>
          </>
        )}
        {(w.context || state.busy || state.probe || state.error) && (
          <>
            <div style={{ margin: '1rem 0' }} role="status">
              {state.busy === 'test' && <Status tone="info">Connecting</Status>}
              {state.probe && <ProbeResult probe={state.probe} />}
              {state.error && <Note tone="bad">{state.error}</Note>}
            </div>
            {state.probe && <div className="grid g2" style={{ gap: '0 1rem' }}>
              <label className="f">Name in the console<input className="in mono" value={w.id} onChange={e => set({ id: e.target.value })} spellCheck="false" /></label>
              <label className="f">Environment<Select value={w.environment} onChange={v => set({ environment: v })} label="Environment" options={Object.entries(ENVIRONMENTS)} /></label>
              <label className="f">Subscription<Select value={w.existing} onChange={v => set({ existing: v })} label="Subscription" options={[...subscriptions.map(s => [s.id, s.name]), ['', 'New subscription']]} /></label>
              {!w.existing && <label className="f">Name of the new subscription<input className="in" value={w.name} onChange={e => set({ name: e.target.value })} /></label>}
              <label className="f">Region, optional<input className="in" value={w.region} onChange={e => set({ region: e.target.value })} placeholder="Central India" /></label>
              <label className="f">Prometheus address, optional<input className="in mono" value={w.prometheus} onChange={e => set({ prometheus: e.target.value })} placeholder="http://prometheus.example:9090" spellCheck="false" /><small>Adds history, request rate, errors and latency.</small></label>
            </div>}
          </>
        )}
      </>
    ) : (
      <>
        <h2 style={{ marginBottom: '.75rem' }}>Choose a subscription</h2>
        <div className="stack">{sample.map(s => <Pick key={s.id} on={s.id === w.subscription} disabled={s.linked} onClick={() => set({ subscription: s.id, clusters: s.clusters.filter(c => !c.tooOld).map(c => c.id) })} title={s.name} sub={<span className="mono">{s.reference}</span>}>{s.linked ? <span className="pill ok">Linked</span> : <span className="dim3 nowrap">{plural(s.clusters.length, 'cluster')}</span>}</Pick>)}</div>
        {chosen && (
          <div style={{ marginTop: '1.25rem' }}>
            <h3 style={{ marginBottom: '.5rem' }}>Clusters in {chosen.name}</h3>
            {chosen.clusters.map(c => (
              <label className="c" key={c.id} style={{ padding: '.5rem 0', alignItems: 'center' }}>
                <input type="checkbox" checked={w.clusters.includes(c.id)} disabled={c.tooOld} onChange={e => set({ clusters: e.target.checked ? [...w.clusters, c.id] : w.clusters.filter(x => x !== c.id) })} />
                <span className="sp"><b>{c.id}</b><span className="dim3 blk">{ENVIRONMENTS[c.environment]}, {c.region}, {c.version}, {plural(c.nodes, 'node')}</span></span>{c.tooOld ? <Status tone="bad">Version too old</Status> : <Status tone="ok">Ready to connect</Status>}
              </label>
            ))}
          </div>
        )}
      </>
    ),
    <>
      <h2 style={{ marginBottom: '.75rem' }}>Who operates {real ? w.id : chosen?.name}?</h2>
      <div className="grid g2" style={{ gap: '0 1rem' }}>
        <label className="f">Group<Select value={w.group} onChange={v => set({ group: v })} label="Group" options={[...groups, ['', 'Nobody yet']]} /></label>
        <label className="f">Role<Select value={w.role} onChange={v => set({ role: v })} label="Role" options={offered.map(r => [r.id, r.name])} /><small>{role?.description} You can narrow it by cluster, namespace or resource later.</small></label>
      </div>
      <Note icon="shield">Every action on {real ? 'this cluster' : 'these clusters'} is recorded in the audit log.</Note>
    </>,
    state.busy ? <Empty title="Connecting">Reading the version, the kinds it serves and its objects.</Empty> : state.error ? <Empty title="This did not work" action={<Button onClick={() => { setState({}); setStep(1); }}>Go back</Button>}>{state.error}</Empty> : state.done && (
      <>
        <h2 style={{ marginBottom: '.75rem' }}><Status tone="ok">{state.done.length === 1 ? `${state.done[0]} is connected` : `${plural(state.done.length, 'cluster')} connected`}</Status></h2>
        <Facts items={[['Clusters', state.done.join(', ')], ['Operated by', w.group ? `${w.group} as ${role?.name}` : 'Platform admins only'], ['Recorded', 'In the audit log']]} />
        <div className="row" style={{ marginTop: '1.25rem' }}><Button className="pri" onClick={() => navigate(`/c/${state.done[0]}`)}>Open {state.done[0]}</Button><Button onClick={() => navigate('/clusters')}>View subscriptions</Button></div>
      </>
    ),
  ];
  return (
    <div className="page" style={{ maxWidth: '61.25rem' }}>
      <div className="head"><div><h1>Onboard clusters</h1><p>Clusters join a subscription, so budget and access are managed together.</p></div></div>
      <ol className="steps">{NAMES.map((n, i) => <li key={n} className={i < step ? 'done' : i === step ? 'on' : ''} aria-current={i === step ? 'step' : undefined}>{n}</li>)}</ol>
      <div className="card"><div className="cb" style={{ padding: '1.25rem' }}>{steps[step]}</div></div>
      {step < 3 && (
        <div className="row" style={{ marginTop: '1rem' }}>
          <Button onClick={() => (step ? setStep(step - 1) : navigate('/clusters'))}>{step ? 'Back' : 'Cancel'}</Button><span className="sp" />
          <Button className="pri" onClick={() => (step === 2 ? connect() : setStep(step + 1))} disabled={state.busy === 'test'} deny={step === 1 && (problem || (real && state.error && 'The backend could not reach this cluster.'))}>{step === 2 ? 'Connect' : 'Continue'}</Button>
        </div>
      )}
    </div>
  );
}
