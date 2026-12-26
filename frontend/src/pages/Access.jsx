import { useQuery } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { rows, useAccess, useCluster, useFleet, useList, useRefresh, useSession } from '../api/hooks.js';
import { Stack } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { closeModal, confirm, ModalHead, openModal, toast } from '../components/overlay.jsx';
import { Avatar, Button, Card, Empty, Failed, Kpi, Note, PageSkeleton, Select, Status, Table, Tabs, Tile } from '../components/ui.jsx';
import { covers, levelOf, LEVELS, PLATFORM, sameScope, scopeText, VERBS } from '../lib/access.js';
import { age, plural } from '../lib/format.js';
import { view } from '../lib/store.js';
import { useViewAs } from '../lib/viewAs.js';
import { remaining } from './Cluster.jsx';
import { Requests, toAnswer, useRequests } from './requests.jsx';

const TABS = [['grants', 'Grants', 'key'], ['roles', 'Roles', 'shield'], ['people', 'People', 'user'], ['check', 'Check access', 'search'], ['requests', 'Requests', 'bell']];
const live = g => !g.expires || new Date(g.expires) > Date.now();
const nameOf = (who, people) => (who.startsWith('user:') ? people.find(p => p.id === who.slice(5))?.name || who.slice(5) : who.slice(6));
const grantsFor = (person, grants) => grants.filter(g => live(g) && (g.who === `user:${person.id}` || person.groups.some(x => g.who === `group:${x}`)));
const capital = s => s[0].toUpperCase() + s.slice(1);

export function Access({ tab }) {
  const navigate = useNavigate();
  const access = useAccess();
  const session = useSession().data;
  const fleet = useFleet().data;
  const manages = access.platform('iam');
  const data = useQuery({ queryKey: ['access'], queryFn: () => api.get('/access'), enabled: manages, refetchInterval: 30_000 });
  const waiting = toAnswer(useRequests().data).length;
  if (!fleet || !session) return <PageSkeleton />;
  if (!manages) {
    return (
      <div className="page" style={{ maxWidth: '62.5rem' }}>
        <div className="head"><div><h1>Your access</h1><p>You can see your own grants. Managing access needs “Manage access”.</p></div></div>
        <Card icon="key" title="Grants" sub={plural(session.grants.length, 'grant')}><GrantTable grants={session.grants} people={[session.person]} roles={session.roles} subscriptions={fleet.subscriptions} /></Card>
        <div style={{ marginTop: '1.125rem' }}><Requests /></div>
      </div>
    );
  }
  if (data.error && !data.data) return <Failed error={data.error} retry={data.refetch} />;
  if (!data.data) return <PageSkeleton />;
  const shown = TABS.some(t => t[0] === tab) ? tab : 'grants';
  const View = { grants: Grants, roles: Roles, people: People, check: Check, requests: Requests }[shown];
  return (
    <div className="page">
      <div className="head" style={{ marginBottom: '.5rem' }}><div><h1>Access</h1><p>Grants combine a person or group, a role, and a scope: organization, subscription, cluster, namespace or a single resource.</p></div></div>
      <Tabs value={shown} onChange={v => navigate(`/access/${v}`)} tabs={TABS.map(([v, text, icon]) => [v, v === 'requests' && waiting ? `${text} (${waiting})` : text, icon])} />
      <View {...data.data} fleet={fleet} session={session} />
    </div>
  );
}

function GrantTable({ grants, people, roles, subscriptions, revoke }) {
  const columns = [{ head: 'Granted to' }, { head: 'Role', width: 11.5, priority: 2 }, { head: 'Scope', width: 17, priority: 3 }, { head: 'Expires', width: 6.5, priority: 2 }, ...(revoke ? [{ width: 6.5, right: true }] : [])];
  return (
    <Table columns={columns} rows={grants.map(g => {
      const person = g.who.startsWith('user:');
      const where = scopeText(g.scope, subscriptions);
      return { key: g.id, cells: [
        <div className="row nw" style={{ gap: '.75rem' }} title={`Granted by ${g.by}, ${age(g.at)} ago`}><Tile icon={person ? 'user' : 'org'} tint={person ? 'sky' : 'vio'} className="sm" /><div className="sp"><b className="trunc blk">{nameOf(g.who, people)}</b><div className="dim3">{!person ? 'Group' : people.find(p => g.who === `user:${p.id}`)?.service ? 'Service' : 'Person'}</div></div></div>,
        <span className="trunc blk">{roles.find(r => r.id === g.role)?.name || g.role}</span>, <><span className="pill">{LEVELS[levelOf(g.scope)]}</span><div className="dim3 trunc" title={where}>{where}</div></>,
        g.expires ? <span className="pill warn">In {remaining(g.expires)}</span> : <span className="dim3">Never</span>, ...(revoke ? [<Button className="sm" onClick={() => revoke(g)}>Revoke</Button>] : []),
      ] };
    })} />
  );
}

function Grants({ grants, roles, people, groups, fleet }) {
  const refresh = useRefresh();
  const scope = view.use(s => s.scope);
  const choose = s => view.set({ scope: s });
  const { subscriptions, clusters } = fleet;
  const namespaces = useCluster(scope.cluster).data?.namespaces || [];
  const all = grants.filter(live);
  const at = (s, others = all) => others.filter(g => covers(s, g.scope));
  const direct = all.filter(g => sameScope(g.scope, scope));
  const inherited = all.filter(g => !sameScope(g.scope, scope) && covers(g.scope, scope));
  const below = at(scope).filter(g => !sameScope(g.scope, scope));
  const level = levelOf(scope);
  const revoke = g =>
    confirm({ title: 'Revoke this grant?', danger: true, action: 'Revoke', body: <p>{nameOf(g.who, people)} loses {roles.find(r => r.id === g.role)?.name} on {scopeText(g.scope, subscriptions)} immediately.</p>, run: async () => { await api.delete(`/access/grants/${g.id}`); toast('ok', 'Grant revoked', true); refresh(); } });
  const table = { people, roles, subscriptions };
  const node = (s, text, icon, depth) => <button type="button" key={JSON.stringify(s)} className={sameScope(s, scope) ? 'on' : ''} style={{ paddingLeft: 8 + depth * 18 }} aria-pressed={sameScope(s, scope)} onClick={() => choose(s)}><Icon name={icon} /><span className="trunc">{text}</span><span className="n">{at(s).length || ''}</span></button>;
  const resources = all.map(g => g.scope).filter((s, i, l) => s.kind && s.cluster === scope.cluster && s.ns === scope.ns && l.findIndex(x => sameScope(x, s)) === i);
  return (
    <>
      <div className="kpis" style={{ marginBottom: '1.125rem' }}>
        <Kpi label="Active grants" value={all.length} detail="Across all scopes" icon="key"><Stack parts={LEVELS.map((l, i) => [all.filter(g => levelOf(g.scope) === i).length, `var(--s${i + 1})`, `at ${l.toLowerCase()} level`])} /></Kpi>
        <Kpi label="People and services" value={people.length} detail={plural(groups.length, 'group')} icon="user" tint="vio" /><Kpi label="Roles" value={roles.length} detail={plural(roles.filter(r => !r.builtIn).length, 'custom role')} icon="shield" tint="grn" /><Kpi label="Temporary grants" value={all.filter(g => g.expires).length} detail="Expire on their own" icon="clock" tint="amb" />
      </div>
      <div className="grid" id="acc-grid" style={{ gridTemplateColumns: 'minmax(13.125rem,18.125rem) minmax(0,1fr)' }}>
        <div className="card tree" style={{ padding: '.75rem', alignSelf: 'start' }}>
          <div className="dim3" style={{ padding: '.25rem .5rem .5rem' }}>Choose a scope. Grants apply to everything beneath it.</div>
          {node({}, 'Whole organization', 'home', 0)}
          {subscriptions.map(s => [node({ sub: s.id }, s.name, 'wallet', 1), ...(scope.sub === s.id ? clusters.filter(c => c.subscription === s.id).map(c => {
            const inCluster = { sub: s.id, cluster: c.id };
            return [node(inCluster, c.id, 'cluster', 2), ...(scope.cluster === c.id ? namespaces.filter(n => !n.startsWith('kube-')).map(ns => [node({ ...inCluster, ns }, ns, 'work', 3), ...(scope.ns === ns ? resources.map(r => node(r, r.kind + (r.name ? `/${r.name}` : ''), 'puzzle', 4)) : [])]) : [])];
          }) : [])])}
        </div>
        <div className="stack">
          <Card title={['Whole organization', subscriptions.find(s => s.id === scope.sub)?.name, scope.cluster, scope.ns, `${scope.kind}${scope.name ? `/${scope.name}` : ''}`][level]} sub={`${LEVELS[level]} level, ${plural(direct.length, 'grant')} set here`}
            right={<Button icon="plus" className="pri sm" onClick={() => openModal(<GrantDialog start={scope} fleet={fleet} roles={roles} people={people} groups={groups} />, { size: 'w', label: 'Grant access' })}>Grant access</Button>}>
            {direct.length ? <GrantTable {...table} grants={direct} revoke={revoke} /> : <p className="dim" style={{ padding: '.5rem 0' }}>Nothing is granted directly at this level.</p>}
          </Card>
          {inherited.length > 0 && <Card title="Inherited" sub="from a wider scope"><GrantTable {...table} grants={inherited} /></Card>}
          {below.length > 0 && <Card title="Granted further down" sub="inside this scope"><GrantTable {...table} grants={below} revoke={revoke} /></Card>}
        </div>
      </div>
    </>
  );
}

function GrantDialog({ start, fleet, roles, people, groups }) {
  const refresh = useRefresh();
  const [g, setG] = useState({ who: groups[0] ? `group:${groups[0]}` : `user:${people[0].id}`, role: roles.find(r => r.id === 'developer')?.id || roles[0].id, hours: '', reason: '' });
  const [scope, setScope] = useState(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = change => setG({ ...g, ...change });
  const { subscriptions, clusters } = fleet;
  const detail = useCluster(scope.cluster).data;
  const kinds = (detail?.kinds || []).filter(k => k.namespaced && k.kind !== 'Event').toSorted((a, b) => a.kind.localeCompare(b.kind));
  const objects = rows(useList(scope.cluster, kinds.find(k => k.kind === scope.kind)?.key, !!scope.kind)).filter(o => o.metadata.namespace === scope.ns).map(o => o.metadata.name);
  const role = roles.find(r => r.id === g.role);
  // Choosing a wider part clears the narrower ones.
  const narrow = (part, value) => {
    const order = ['sub', 'cluster', 'ns', 'kind', 'name'];
    setScope({ ...Object.fromEntries(order.slice(0, order.indexOf(part)).map(k => [k, scope[k]]).filter(x => x[1])), ...(value ? { [part]: value } : {}) });
  };
  const save = async e => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/access/grants', { ...g, scope, hours: Number(g.hours) || null });
      view.set({ scope });
      closeModal();
      toast('ok', `${nameOf(g.who, people)} now has ${role.name}`, true);
      refresh();
    } catch (x) {
      setError(x.message);
      setBusy(false);
    }
  };
  const field = (part, text, any, options, enabled = true) => <label className="f">{text}<Select value={scope[part] || ''} onChange={v => narrow(part, v)} label={text} disabled={!enabled} options={[['', any], ...options]} /></label>;
  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <ModalHead title="Grant access" />
      <div className="mb">
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <label className="f">Person or group<Select value={g.who} onChange={v => set({ who: v })} label="Person or group" options={[...groups.map(x => [`group:${x}`, `${x} (group)`]), ...people.map(p => [`user:${p.id}`, p.name])]} /></label>
          <label className="f">Role<Select value={g.role} onChange={v => set({ role: v })} label="Role" options={roles.map(r => [r.id, r.name])} /></label>
        </div>
        <p className="dim" style={{ margin: '-.25rem 0 .875rem' }}>{role.description}</p>
        <h3 style={{ marginBottom: '.5rem' }}>Scope</h3>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          {field('sub', 'Subscription', 'Whole organization', subscriptions.map(s => [s.id, s.name]))}
          {field('cluster', 'Cluster', 'All clusters', clusters.filter(c => c.subscription === scope.sub).map(c => c.id), !!scope.sub)}
          {field('ns', 'Namespace', 'All namespaces', detail?.namespaces || [], !!scope.cluster)}
          {field('kind', 'Resource kind', 'All kinds', [...new Set(kinds.map(k => k.kind))], !!scope.ns)}
          {scope.kind && field('name', 'Object', 'All of this kind', objects)}
          <label className="f">Expires<Select value={g.hours} onChange={v => set({ hours: v })} label="Expires" options={[['', 'Never'], ['4', 'In 4 hours'], ['24', 'In 1 day'], ['168', 'In 7 days']]} /></label>
        </div>
        <label className="f">Reason<input className="in" value={g.reason} onChange={e => set({ reason: e.target.value })} placeholder="Shown in the audit log" maxLength="500" /></label>
        <Note icon="key"><b>{LEVELS[levelOf(scope)]} level.</b> {nameOf(g.who, people)} gets {role.name} on {scopeText(scope, subscriptions)}.</Note>
        {g.role === 'admin' && !scope.sub && <div style={{ marginTop: '.5rem' }}><Note tone="warn">This gives full control of everything, including who else has access.</Note></div>}
        {error && <div style={{ marginTop: '.5rem' }} role="alert"><Note tone="bad">{error}</Note></div>}
      </div>
      <div className="mf"><Button onClick={closeModal}>Cancel</Button><button type="submit" className="btn pri" disabled={busy}>Grant access</button></div>
    </form>
  );
}

function Roles({ roles, grants, session }) {
  const refresh = useRefresh();
  const [id, setId] = useState(roles[0].id);
  const r = roles.find(x => x.id === id) || roles[0];
  const assignees = x => new Set(grants.filter(g => live(g) && g.role === x.id).map(g => g.who)).size;
  const save = async change => {
    const { name, description, permissions, platform } = { ...r, ...change };
    try {
      await api.post(`/access/roles/${r.id}`, { name, description, permissions, platform });
      refresh();
    } catch (e) {
      toast('bad', e.message);
    }
  };
  const toggle = (list = [], v) => (list.includes(v) ? list.filter(x => x !== v) : [...list, v]);
  const create = from =>
    confirm({
      title: from ? `Duplicate ${from.name}` : 'Create a custom role', action: 'Create role',
      body: <><label className="f">Name<input className="in" name="name" required maxLength="100" defaultValue={from ? `${from.name} copy` : ''} autoFocus /></label><label className="f">Description<input className="in" name="description" maxLength="500" defaultValue={from?.description} /></label></>,
      run: async form => {
        const made = await api.post('/access/roles', { name: form.get('name').trim(), description: form.get('description').trim(), permissions: from?.permissions || {}, platform: from?.platform || [] });
        setId(made.id);
        toast('ok', `${made.name} created`, true);
        refresh();
      },
    });
  const remove = () => confirm({ title: `Delete ${r.name}?`, danger: true, action: 'Delete', body: <p>Roles that are still granted to someone cannot be deleted.</p>, run: async () => { await api.delete(`/access/roles/${r.id}`); toast('ok', 'Role deleted', true); refresh(); } });
  return (
    <div className="grid" id="acc-grid" style={{ gridTemplateColumns: 'minmax(13.125rem,16.875rem) minmax(0,1fr)' }}>
      <div className="stack" style={{ alignSelf: 'start', gap: '.5rem' }}>
        {roles.map(x => <button type="button" key={x.id} className={`pick ${x.id === r.id ? 'on' : ''}`} aria-pressed={x.id === r.id} onClick={() => setId(x.id)}><div><b>{x.name}</b><span>{x.description}</span><div className="dim3" style={{ marginTop: '.25rem' }}>{x.builtIn ? 'Built in' : 'Custom'}, {plural(assignees(x), 'assignee')}</div></div></button>)}
        <Button icon="plus" onClick={() => create()}>Create a custom role</Button>
      </div>
      <Card title={r.name} sub={r.builtIn ? 'Built-in roles cannot be edited. Duplicate one to change it.' : 'Changes apply immediately.'} right={<div className="row"><Button icon="copy" className="sm" onClick={() => create(r)}>Duplicate</Button>{!r.builtIn && <Button icon="trash" className="sm bad" onClick={remove}>Delete</Button>}</div>}>
        <div className="tw">
          <table className="mx">
            <thead><tr><th><span>Resources</span></th>{VERBS.map(v => <th key={v}><span>{capital(v)}</span></th>)}</tr></thead>
            <tbody>
              {session.groups.map(g => (
                <tr key={g.id}>
                  <td style={{ fontWeight: 500 }}>{g.name}</td>
                  {VERBS.map(v => {
                    const on = r.permissions[g.id]?.includes(v);
                    return (
                      <td key={v}>
                        {!g.verbs.includes(v) ? <span className="sr">Not applicable</span> : !r.builtIn ? <input type="checkbox" checked={!!on} onChange={() => save({ permissions: { ...r.permissions, [g.id]: toggle(r.permissions[g.id], v) } })} aria-label={`${g.name}: ${v}`} />
                          : on ? <span className="y" title="Allowed"><Icon name="check" /><span className="sr">Allowed</span></span> : <span className="no" title="Not granted">–<span className="sr">Not granted</span></span>}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <h3 style={{ margin: '1.125rem 0 .5rem' }}>Platform permissions</h3>
        {PLATFORM.map(([p, text]) => <div key={p} style={{ padding: '.25rem 0' }}>{!r.builtIn ? <label className="c"><input type="checkbox" checked={r.platform.includes(p)} onChange={() => save({ platform: toggle(r.platform, p) })} />{text}</label> : r.platform.includes(p) ? <Status tone="ok">{text}</Status> : <span className="st dim3"><Icon name="idle" />{text}</span>}</div>)}
      </Card>
    </div>
  );
}

const question = { person: '', verb: 'exec', kind: 'Pod', cluster: '', ns: '', name: '' };
function People({ people, grants, roles, session }) {
  const navigate = useNavigate();
  const viewAs = useViewAs();
  const ask = p => {
    question.person = p.id;
    navigate('/access/check');
  };
  return (
    <Card icon="user" title="People" sub={plural(people.length, 'account')}>
      <Table columns={[{ head: 'Name' }, { head: 'Signs in with', width: 10, priority: 3 }, { head: 'Roles', width: 15, priority: 2 }, { head: 'Last active', width: 7.5, priority: 3 }, { width: 16, right: true }]}
        rows={people.map(p => {
          const names = [...new Set(grantsFor(p, grants).map(g => roles.find(r => r.id === g.role)?.name))];
          return { key: p.id, cells: [
            <div className="row nw" style={{ gap: '.75rem' }}><Avatar person={p} /><div className="sp"><b className="trunc blk">{p.name}</b><div className="dim3 trunc">{p.groups.join(', ') || p.mail}</div></div></div>, <span className="dim">{p.via}</span>,
            names.length ? <><span className="pill">{names[0]}</span>{names.length > 1 && <span className="dim3 nowrap" title={names.join(', ')}> +{names.length - 1}</span>}</> : <span className="dim3">No access</span>, p.id === session.person.id ? 'Now' : p.lastSeen ? `${age(p.lastSeen)} ago` : 'Never',
            <div className="row nw" style={{ justifyContent: 'flex-end' }}><Button className="sm" onClick={() => ask(p)}>Check access</Button>{!p.service && p.id !== session.real.id && session.mayViewAs && <Button className="sm" onClick={() => viewAs(p)}>View as</Button>}</div>,
          ] };
        })} />
    </Card>
  );
}

function Check({ people, fleet, session }) {
  const [q, setQ] = useState(() => ({ ...question, person: question.person || people[0].id, cluster: question.cluster || fleet.clusters[0]?.id || '' }));
  const set = change => setQ(old => Object.assign(question, { ...old, ...change }) && { ...old, ...change });
  const detail = useCluster(q.cluster).data;
  const kinds = useMemo(() => (detail?.kinds || []).filter(k => k.kind !== 'Event').toSorted((a, b) => a.kind.localeCompare(b.kind)), [detail]);
  const kind = kinds.find(k => k.kind === q.kind);
  const verbs = session.groups.find(g => g.id === kind?.permissionGroup)?.verbs || VERBS;
  const verb = verbs.includes(q.verb) ? q.verb : verbs[0];
  const ns = kind?.namespaced ? (detail.namespaces.includes(q.ns) ? q.ns : detail.namespaces[0]) : '';
  const body = { person: q.person, verb, group: kind?.permissionGroup, scope: { sub: fleet.clusters.find(c => c.id === q.cluster)?.subscription, cluster: q.cluster, ...(ns ? { ns } : {}), kind: q.kind, ...(q.name.trim() ? { name: q.name.trim() } : {}) } };
  const answer = useQuery({ queryKey: ['check', body], queryFn: () => api.post('/access/check', body), enabled: !!kind, placeholderData: old => old });
  const a = answer.data;
  const person = people.find(p => p.id === q.person);
  if (!fleet.clusters.length) return <Empty title="No clusters yet">Connect a cluster to check access on it.</Empty>;
  return (
    <div className="grid g2">
      <Card title="Ask a question">
        <label className="f">Person or service<Select value={q.person} onChange={v => set({ person: v })} label="Person" options={people.map(p => [p.id, p.name])} /></label>
        <div className="grid" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <label className="f">Action<Select value={verb} onChange={v => set({ verb: v })} label="Action" options={verbs} /></label><label className="f">Resource kind<Select value={q.kind} onChange={v => set({ kind: v })} label="Kind" options={[...new Set(kinds.map(k => k.kind))]} /></label>
        </div>
        <label className="f">Cluster<Select value={q.cluster} onChange={v => set({ cluster: v })} label="Cluster" options={fleet.clusters.map(c => c.id)} /></label>
        {ns && <label className="f">Namespace<Select value={ns} onChange={v => set({ ns: v })} label="Namespace" options={detail.namespaces} /></label>}
        <label className="f" style={{ margin: 0 }}>Object name, optional<input className="in mono" value={q.name} onChange={e => set({ name: e.target.value })} placeholder="checkout-api" autoComplete="off" /></label>
      </Card>
      <div className="stack">
        {answer.error && <Failed error={answer.error} />}
        {a && (
          <>
            <div className={`verdict ${a.allowed ? 'ok' : 'bad'}`} role="status"><Icon name={a.allowed ? 'ok' : 'bad'} /><div><b style={{ fontSize: '.9375rem' }}>{a.allowed ? 'Allowed' : 'Denied'}</b><p>{person?.name} {a.allowed ? 'can' : 'cannot'} {verb} {q.kind}{q.name ? ` ${q.name}` : ' objects'} in {[ns, q.cluster].filter(Boolean).join(' on ')}.</p><p className="dim" style={{ marginTop: '.25rem' }}>{a.text}</p></div></div>
            <Card title="Grants considered">
              {!a.considered.length ? <Empty title="No grants">This account has no access yet.</Empty> : <ul className="trace">{a.considered.map(x => <li key={x.grant.id}>{x.covers && x.allows ? <Status tone="ok">Allows</Status> : <span className="st dim3"><Icon name="idle" />{x.covers ? 'No such action' : 'Out of scope'}</span>}<div><b style={{ fontWeight: 500 }}>{x.role}</b> to {nameOf(x.grant.who, people)}<div className="dim3">{scopeText(x.grant.scope, fleet.subscriptions)}</div></div></li>)}</ul>}
            </Card>
          </>
        )}
      </div>
    </div>
  );
}
