import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client.js';
import { useRefresh, useSession } from '../api/hooks.js';
import { toast } from '../components/overlay.jsx';
import { Button, Card, copyText, Failed, Note, PageSkeleton, Select, Status } from '../components/ui.jsx';
import { age, stamp } from '../lib/format.js';
import { Foot, list, Secret, Toggle, useSection } from './form.jsx';

/** Loads what the forms below show. Each gets a key of the saved values, so saving starts it afresh. */
function useSystem(interval = false) {
  return useQuery({ queryKey: ['settings', 'system'], queryFn: () => api.get('/settings/system'), refetchInterval: interval });
}
function Loaded({ query, children }) {
  if (query.error && !query.data) return <Failed error={query.error} retry={query.refetch} />;
  return query.data ? children(query.data) : <PageSkeleton />;
}

const Amount = ({ label, unit, value, onChange, min, max, children }) => <label className="f">{label}{unit && `, ${unit}`}<input className="in" type="number" min={min} max={max} value={value} onChange={e => onChange(e.target.value)} required />{children && <small>{children}</small>}</label>;
const numbers = (v, but = []) => Object.fromEntries(Object.entries(v).map(([k, x]) => [k, but.includes(k) ? x : Number(x)]));

// ---- sign-in ----

export const Entra = () => <Loaded query={useSystem()}>{d => <EntraForm key={JSON.stringify(d.entra)} entra={d.entra} />}</Loaded>;
function EntraForm({ entra: e }) {
  const form = useSection('entra', { enabled: e.enabled, tenantId: e.tenantId, clientId: e.clientId, clientSecret: '' });
  const { value: v, set } = form;
  const callback = `${location.origin}/login/oauth2/code/entra`;
  return (
    <Card icon="link" title="Azure DevOps" sub="People of your Microsoft Entra tenant" right={<Status tone={e.enabled ? 'ok' : 'idle'} plate>{e.enabled ? 'On' : 'Off'}</Status>}>
      <form onSubmit={form.save}>
        {e.fromEnvironment && <div style={{ marginBottom: '1rem' }}><Note>These values come from the backend’s environment. What you save here replaces them.</Note></div>}
        <Toggle on={v.enabled} onChange={enabled => set({ enabled })} label="Sign in with Microsoft" />
        <div className="cpy"><span>Redirect URI</span><code>{callback}</code><Button icon="copy" className="ghost ic sm" onClick={() => copyText(callback)} aria-label="Copy the redirect URI" /></div>
        <label className="f" style={{ marginTop: '1rem' }}>Tenant ID<input className="in mono" value={v.tenantId} onChange={x => set({ tenantId: x.target.value.trim() })} autoComplete="off" spellCheck="false" /></label>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <label className="f">Client ID<input className="in mono" value={v.clientId} onChange={x => set({ clientId: x.target.value.trim() })} autoComplete="off" spellCheck="false" /></label>
          <label className="f">Client secret<Secret stored={e.hasSecret} value={v.clientSecret} onChange={x => set({ clientSecret: x.target.value })} /></label>
        </div>
        <Foot form={form} />
      </form>
    </Card>
  );
}

export const Sessions = () => <Loaded query={useSystem()}>{d => <SessionsForm key={JSON.stringify(d.sessions)} sessions={d.sessions} />}</Loaded>;
function SessionsForm({ sessions }) {
  const form = useSection('sessions', sessions, v => numbers(v, ['addressHeader']));
  const { value: v, set } = form;
  return (
    <Card icon="shield" title="Sessions and lockout">
      <form onSubmit={form.save}>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <Amount label="Longest session" unit="hours" min="1" max="720" value={v.hours} onChange={hours => set({ hours })} />
          <Amount label="Ends without activity" unit="minutes" min="5" max="1440" value={v.idleMinutes} onChange={idleMinutes => set({ idleMinutes })} />
          <Amount label="Wrong passwords per person" min="3" max="50" value={v.failures} onChange={failures => set({ failures })} />
          <Amount label="Wrong passwords per address" min="5" max="1000" value={v.addressFailures} onChange={addressFailures => set({ addressFailures })} />
          <Amount label="Locked for" unit="minutes" min="1" max="1440" value={v.lockoutMinutes} onChange={lockoutMinutes => set({ lockoutMinutes })} />
          <label className="f">Header with the visitor’s address<input className="in mono" value={v.addressHeader} onChange={e => set({ addressHeader: e.target.value.trim() })} placeholder="True-Client-IP" spellCheck="false" /></label>
        </div>
        <p className="dim3" style={{ margin: '0 0 1rem' }}>Behind Akamai the header is usually True-Client-IP. Only fill it in when nobody can reach the console except through Akamai, because others could send a false address.</p>
        <Foot form={form} />
      </form>
    </Card>
  );
}

// ---- schedules ----

const JOBS = {
  measure: ['Measure use', 'Reads CPU and memory of every workload for recommendations and costs'],
  optimize: ['Apply policies', 'Resizes, scales to zero and wakes up, as the policies say'],
  alerts: ['Send alerts', 'Looks for new critical and warning alerts to send'],
  budgets: ['Check budgets', 'Compares the forecast of each subscription with its budget'],
  messages: ['Deliver messages', 'Sends waiting Teams and email messages, and tries failed ones again'],
  cleanup: ['Clean up', 'Removes records older than the times under System'],
};
export const Schedules = () => <Loaded query={useSystem(5000)}>{d => <SchedulesForm key={JSON.stringify([d.zone, d.jobs.map(j => [j.on, j.when])])} zone={d.zone} jobs={d.jobs} />}</Loaded>;
function SchedulesForm({ zone, jobs }) {
  const form = useSection('jobs', { zone, jobs: Object.fromEntries(jobs.map(j => [j.id, { on: j.on, when: j.when }])) });
  const refresh = useRefresh();
  const { value: v, set } = form;
  const change = (id, x) => set({ jobs: { ...v.jobs, [id]: { ...v.jobs[id], ...x } } });
  const run = async id => {
    try {
      await api.post(`/settings/jobs/${id}/run`);
      toast('ok', `${JOBS[id][0]} started`);
      setTimeout(refresh, 1500);
    } catch (e) {
      toast('bad', e.message);
    }
  };
  const zones = [...new Set([zone, 'UTC', ...Intl.supportedValuesOf('timeZone')])];
  return (
    <Card icon="clock" title="Schedules" sub="What the console does by itself">
      <form onSubmit={form.save} className="jobs">
        <p className="dim" style={{ marginBottom: '1rem' }}>Write an interval such as <span className="mono">30s</span>, <span className="mono">5m</span> or <span className="mono">6h</span>, or a cron line with five fields such as <span className="mono">0 2 * * 1-5</span> for 02:00 on weekdays.</p>
        <div className="jl">
          {jobs.map(j => {
            const [name, detail] = JOBS[j.id] || [j.id, ''];
            const mine = v.jobs[j.id];
            return (
              <div className="jr" key={j.id}>
                <button type="button" role="switch" aria-checked={mine.on} aria-label={name} className="swb" disabled={!j.canStop} title={j.canStop ? undefined : 'This one is always on'} onClick={() => change(j.id, { on: !mine.on })}><i className="sw" /></button>
                <div><b>{name}</b><small>{detail}</small></div>
                <input className="in mono" value={mine.when} onChange={e => change(j.id, { when: e.target.value })} aria-label={`${name}, when`} disabled={!mine.on} spellCheck="false" placeholder={j.usual} />
                <div className="jt">{j.problem ? <Status tone="bad"><span title={j.problem}>Failed {age(j.last)} ago</span></Status> : <span>{j.last ? `Ran ${age(j.last)} ago` : 'Not run yet'}</span>}<small title={j.next ? stamp(j.next) : undefined}>{j.next ? `Next ${stamp(j.next)}` : 'Switched off'}</small></div>
                <Button className="sm" icon="play" onClick={() => run(j.id)}>Run now</Button>
              </div>
            );
          })}
        </div>
        <div style={{ maxWidth: '20rem', margin: '1.25rem 0' }}><label className="f">Time zone of cron lines<Select value={v.zone} onChange={z => set({ zone: z })} label="Time zone" options={zones} /></label></div>
        <Foot form={form} />
      </form>
    </Card>
  );
}

// ---- metrics ----

const QUERIES = [
  ['Requests of a whole cluster', 'At the gateway', [['rps', 'Requests per second'], ['err', 'Error rate, percent'], ['p95', 'p95 latency, milliseconds']]],
  ['Requests of one application', 'Tried before Istio, Spring Boot and OpenTelemetry. Leave empty to use only those.', [['appRps', 'Requests per second'], ['appErr', 'Error rate, percent'], ['appP95', 'p95 latency, milliseconds']]],
  ['Kafka and network of one application', 'Shown on its Traffic tab', [['messages', 'Messages per second'], ['lag', 'Messages waiting'], ['netIn', 'Network in, KB per second'], ['netOut', 'Network out, KB per second']]],
  ['CPU, memory and network', 'Whole clusters, pods and nodes', [['cpu', 'CPU, percent'], ['mem', 'Memory, percent'], ['net', 'Network out, MB per second'], ['podCpu', 'CPU of pods, millicores'], ['podMem', 'Memory of pods, MB'], ['nodeCpu', 'CPU of nodes, percent'], ['nodeMem', 'Memory of nodes, percent']]],
];
export const Queries = () => <Loaded query={useSystem()}>{d => <QueriesForm key={JSON.stringify(d.queries)} system={d} />}</Loaded>;
function QueriesForm({ system: d }) {
  const form = useSection('queries', d.queries);
  const { value: v, set } = form;
  const [cluster, setCluster] = useState(d.prometheus[0] || '');
  const [answers, setAnswers] = useState({});
  const attempt = async id => {
    setAnswers(old => ({ ...old, [id]: { busy: true } }));
    const answer = await api.post('/settings/queries/try', { cluster, query: v[id] }).catch(e => ({ problem: e.message }));
    setAnswers(old => ({ ...old, [id]: answer }));
  };
  const preset = Object.entries(d.gateways).find(([, q]) => ['rps', 'err', 'p95'].every(k => q[k] === v[k]))?.[0] || '';
  return (
    <form onSubmit={form.save} className="stack">
      <Card icon="chart" title="Where figures come from">
        <p className="dim" style={{ marginBottom: '1rem' }}>Charts over time come from the Prometheus of each cluster with these queries. The console fills in <span className="mono">$namespace</span>, <span className="mono">$pods</span>, <span className="mono">$nodes</span>, <span className="mono">$workload</span> and <span className="mono">$group</span>. An empty field goes back to the usual query.</p>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <label className="f">Gateway of your clusters<Select value={preset} onChange={g => g && set(d.gateways[g])} label="Gateway" options={[...(preset ? [] : [['', 'Own queries']]), ...Object.keys(d.gateways)]} /></label>
          <label className="f">Try queries on<Select value={cluster} onChange={setCluster} label="Cluster to try on" disabled={!d.prometheus.length} options={d.prometheus.length ? d.prometheus : [['', 'No cluster has a Prometheus address']]} /></label>
        </div>
        <Foot form={form} />
      </Card>
      {QUERIES.map(([title, sub, fields]) => (
        <Card key={title} icon="search" title={title} sub={sub}>
          {fields.map(([id, name]) => {
            const answer = answers[id];
            const filled = /\$(namespace|pods|nodes|workload|group)/.test(v[id]);
            return (
              <div className="qry" key={id}>
                <label className="f">{name}<textarea className="in" value={v[id] || ''} onChange={e => set({ [id]: e.target.value })} spellCheck="false" /></label>
                <div className="row">
                  <Button className="sm" icon="play" onClick={() => attempt(id)} disabled={answer?.busy} deny={!cluster ? 'No cluster has a Prometheus address yet.' : filled ? 'This one needs an application. Open its Traffic or Metrics tab to see the result.' : !v[id] && 'There is no query to try.'}>Try</Button>
                  {(v[id] || '') !== d.usualQueries[id] && <Button className="sm ghost" onClick={() => set({ [id]: d.usualQueries[id] })}>Use the usual query</Button>}
                  {answer && !answer.busy && (answer.problem ? <Status tone="warn">{answer.problem}</Status> : <Status tone="ok">{Number(answer.value.toPrecision(4))}</Status>)}
                </div>
              </div>
            );
          })}
        </Card>
      ))}
    </form>
  );
}

// ---- system ----

export const System = () => (
  <Loaded query={useSystem()}>
    {d => <div className="grid g2" style={{ alignItems: 'start' }}><Live key={JSON.stringify(d.connection)} connection={d.connection} /><Limits key={JSON.stringify(d.limits)} limits={d.limits} /></div>}
  </Loaded>
);
function Live({ connection }) {
  const form = useSection('connection', connection, v => ({ ...v, seconds: Number(v.seconds) }));
  const { value: v, set } = form;
  const used = useSession().data?.connection?.live;
  const pick = (live, title, text) => <button type="button" className={`pick ${v.live === live ? 'on' : ''}`} aria-pressed={v.live === live} onClick={() => set({ live })}><div className="sp"><b>{title}</b><span>{text}</span></div></button>;
  return (
    <Card icon="pulse" title="Live logs and shells" right={<Status tone="ok" plate>{used === 'poll' ? 'Polling' : 'Streaming'}</Status>}>
      <form onSubmit={form.save}>
        <div className="grid g2" style={{ marginBottom: '1rem' }}>
          {pick('stream', 'Streaming', 'One open connection. Fastest, and needs a proxy that allows WebSockets and streams.')}
          {pick('poll', 'Polling', 'Short requests again and again. Works through Akamai and other strict proxies.')}
        </div>
        {v.live === 'poll' && (
          <>
            <Amount label="Ask for new log lines every" unit="seconds" min="1" max="30" value={v.seconds} onChange={seconds => set({ seconds })} />
            <div style={{ marginBottom: '1rem' }}><Note>A shell answers within 10 seconds even when nothing happens, so the proxy must wait at least 15. With more than one backend, the ingress has to keep each person on the same one. The files in deploy/kubernetes do that with a cookie.</Note></div>
          </>
        )}
        <Foot form={form} />
        <p className="dim3" style={{ marginTop: '1rem' }}>Applies to everyone. Pages that are open follow within a minute, and open shells start again. Everything else always uses short requests.</p>
      </form>
    </Card>
  );
}

function Limits({ limits }) {
  const hosts = ['allowedServers', 'webhookHosts'];
  const form = useSection('limits', { ...limits, allowedServers: limits.allowedServers.join(', '), webhookHosts: limits.webhookHosts.join(', ') }, v => ({ ...numbers(v, hosts), allowedServers: list(v.allowedServers), webhookHosts: list(v.webhookHosts) }));
  const { value: v, set } = form;
  const amount = (id, label, unit, min, max, text) => <Amount label={label} unit={unit} min={min} max={max} value={v[id]} onChange={x => set({ [id]: x })}>{text}</Amount>;
  return (
    <Card icon="conf" title="Limits">
      <form onSubmit={form.save}>
        <h3 className="ph3" style={{ marginTop: 0 }}>Connections</h3>
        <label className="f">Kubernetes API servers that may be added<input className="in mono" value={v.allowedServers} onChange={e => set({ allowedServers: e.target.value })} placeholder="*.azmk8s.io" spellCheck="false" /><small>Host names with commas between them. Empty means any.</small></label>
        <label className="f">More hosts for Teams webhooks<input className="in mono" value={v.webhookHosts} onChange={e => set({ webhookHosts: e.target.value })} spellCheck="false" /><small>For a relay of your own. The Microsoft addresses are always allowed.</small></label>
        <h3 className="ph3">Automatic changes</h3>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          {amount('suggestHours', 'Measure before recommending', 'hours', 1, 168)}
          {amount('automateHours', 'Measure before changing', 'hours', 24, 168)}
          {amount('watchMinutes', 'Watch each resize for', 'minutes', 5, 240)}
          {amount('pauseDays', 'Pause after going back', 'days', 1, 90)}
          {amount('atOnce', 'Changes at the same time', '', 1, 100)}
          {amount('tokenDays', 'Warn before a token ends', 'days', 1, 90)}
        </div>
        <h3 className="ph3">How long records are kept</h3>
        <div className="grid g3" style={{ gap: '0 1rem' }}>
          {amount('messageDays', 'Messages', 'days', 1, 365)}
          {amount('changeDays', 'Changes', 'days', 90, 3650)}
          {amount('costDays', 'Costs', 'days', 31, 3650)}
        </div>
        <Foot form={form} />
      </form>
    </Card>
  );
}
