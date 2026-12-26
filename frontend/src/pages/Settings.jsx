import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useRefresh } from '../api/hooks.js';
import { Icon } from '../components/Icon.jsx';
import { toast } from '../components/overlay.jsx';
import { Button, Card, copyText, Facts, Failed, Note, PageSkeleton, Select, Status, Table, Tabs } from '../components/ui.jsx';
import { age } from '../lib/format.js';
import { Costs } from './prices.jsx';

const TABS = [['signin', 'Sign-in', 'user'], ['notifications', 'Notifications', 'bell'], ['requests', 'Access requests', 'key'], ['costs', 'Costs', 'wallet']];

export function Settings({ tab }) {
  const navigate = useNavigate();
  const shown = TABS.some(t => t[0] === tab) ? tab : 'signin';
  const settings = useQuery({ queryKey: ['settings'], queryFn: () => api.get('/settings'), refetchInterval: shown === 'notifications' ? 5000 : false });
  if (settings.error && !settings.data) return <Failed error={settings.error} retry={settings.refetch} />;
  if (!settings.data) return <PageSkeleton />;
  const View = { signin: SignIn, notifications: Notifications, requests: Requests, costs: Costs }[shown];
  return (
    <div className="page set">
      <div className="head" style={{ marginBottom: '.5rem' }}><div><h1>Settings</h1><p>Who can sign in, where messages go, who may ask for access, and what things cost. Changes apply at once and are recorded in the audit log.</p></div></div>
      <Tabs value={shown} onChange={v => navigate(`/settings/${v}`)} tabs={TABS} />
      {!settings.data.canStoreSecrets && <div style={{ marginBottom: '1rem' }}><Note tone="warn">Secrets cannot be stored yet. Set <span className="mono">KRO_ENCRYPTION_KEY</span> on the backend and restart it.</Note></div>}
      <View {...settings.data} />
    </div>
  );
}

const Toggle = ({ on, onChange, label, detail }) => <button type="button" role="switch" aria-checked={on} className="tog" onClick={() => onChange(!on)}><span><b>{label}</b>{detail && <small>{detail}</small>}</span><i className="sw" /></button>;
const Secret = ({ stored, ...props }) => <input className="in mono" type="password" autoComplete="new-password" spellCheck="false" placeholder={stored ? 'Stored. Type to replace it.' : ''} {...props} />;
const list = text => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];

/** Local copy of one section. The parent gives it a key made of the saved values, so saving starts it afresh. */
function useSection(section, start, toBody = v => v) {
  const refresh = useRefresh();
  const [value, setValue] = useState(start);
  const [state, setState] = useState({});
  const [first] = useState(() => JSON.stringify(start));
  const set = change => {
    setValue(old => ({ ...old, ...change }));
    setState({});
  };
  const save = async e => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api.put(`/settings/${section}`, toBody(value));
      setState({});
      toast('ok', 'Settings saved', true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return { value, set, save, dirty: JSON.stringify(value) !== first, ...state };
}

const Foot = ({ form, children }) => (
  <>
    {form.error && <div role="alert" style={{ marginBottom: '.875rem' }}><Note tone="bad">{form.error}</Note></div>}
    <div className="row"><button type="submit" className="btn pri" disabled={!form.dirty || form.busy}>{form.busy ? 'Saving' : 'Save'}</button>{children}</div>
  </>
);

/** Sends with the saved settings, so unsaved changes have to be saved first. */
function Test({ channel, dirty, ready }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const r = await api.post(`/settings/test/${channel}`);
      toast(r.sent ? 'ok' : 'bad', r.sent ? 'Test message sent' : r.problem);
    } catch (e) {
      toast('bad', e.message);
    }
    setBusy(false);
  };
  return <Button icon="forward" onClick={run} disabled={busy} deny={dirty ? 'Save your changes first.' : !ready && 'Fill this in and save it first.'}>{busy ? 'Sending' : 'Send a test'}</Button>;
}

function SignIn({ github, entra, roles, subscriptions }) {
  return (
    <div className="grid g21">
      <GitHub key={JSON.stringify(github)} github={github} roles={roles} subscriptions={subscriptions} />
      <div className="stack">
        <Card icon="link" title="Azure DevOps" right={<Status tone={entra ? 'ok' : 'idle'} plate>{entra ? 'On' : 'Off'}</Status>}>
          <p className="dim">People of your Microsoft Entra tenant. Set <span className="mono">ENTRA_TENANT_ID</span>, <span className="mono">ENTRA_CLIENT_ID</span> and <span className="mono">ENTRA_CLIENT_SECRET</span> where the backend runs.</p>
        </Card>
        <Card icon="shield" title="Email and password" right={<Status tone="ok" plate>On</Status>}>
          <p className="dim" style={{ marginBottom: '.875rem' }}>For the first administrator, so you can always get back in.</p>
          <Facts items={[['Lockout', '5 failed attempts, 15 minutes'], ['Session', 'Ends after 30 minutes without activity']]} />
        </Card>
      </div>
    </div>
  );
}

const CopyLine = ({ label, text }) => <div className="cpy"><span>{label}</span><code>{text}</code><Button icon="copy" className="ghost ic sm" onClick={() => copyText(text)} title={`Copy the ${label.toLowerCase()}`} aria-label={`Copy the ${label.toLowerCase()}`} /></div>;

function GitHub({ github: g, roles, subscriptions }) {
  const form = useSection('github', { enabled: g.enabled, clientId: g.clientId || '', clientSecret: '', organizations: g.organizations.join(', '), role: g.role || '', subscription: g.subscription || '' }, v => ({ ...v, organizations: list(v.organizations) }));
  const { value: v, set } = form;
  return (
    <Card icon="user" title="GitHub" sub="Only members of your organization get in" right={<Status tone={g.enabled ? 'ok' : 'idle'} plate>{g.enabled ? 'On' : 'Off'}</Status>}>
      <form onSubmit={form.save}>
        {g.fromEnvironment && <div style={{ marginBottom: '1rem' }}><Note>These values come from the backend’s environment. What you save here replaces them.</Note></div>}
        <Toggle on={v.enabled} onChange={enabled => set({ enabled })} label="Sign in with GitHub" detail="Adds Continue with GitHub to the sign-in page" />
        <details className="help" open={!g.clientId}>
          <summary>Create the OAuth app in GitHub</summary>
          <ol><li>In GitHub, open your organization’s settings, then Developer settings, OAuth apps, New OAuth app.</li><li>Paste the two addresses below.</li><li>Copy the client ID, generate a client secret, and enter both here.</li><li>If GitHub asks, an organization owner approves the app. Without that, GitHub hides who is a member.</li></ol>
        </details>
        <CopyLine label="Homepage URL" text={location.origin} />
        <CopyLine label="Callback URL" text={`${location.origin}/login/oauth2/code/github`} />
        <div className="grid g2" style={{ gap: '0 1rem', marginTop: '1rem' }}>
          <label className="f">Client ID<input className="in mono" value={v.clientId} onChange={e => set({ clientId: e.target.value })} autoComplete="off" spellCheck="false" /></label>
          <label className="f">Client secret<Secret stored={g.hasSecret} value={v.clientSecret} onChange={e => set({ clientSecret: e.target.value })} /></label>
        </div>
        <label className="f">Allowed organizations<input className="in" value={v.organizations} onChange={e => set({ organizations: e.target.value })} placeholder="my-company, my-company-labs" autoComplete="off" spellCheck="false" /><small>The name in the GitHub address, github.com/my-company. Anyone who is not an active member of one of them is refused, and no account is created.</small></label>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <label className="f">Default role for members<Select value={v.role} onChange={role => set({ role })} label="Default role" options={[['', 'No role until someone grants one'], ...roles.map(r => [r.id, r.name])]} /><small>Applies to everyone in these organizations.</small></label>
          <label className="f">On<Select value={v.subscription} onChange={subscription => set({ subscription })} label="Default scope" disabled={!v.role} options={[['', 'All subscriptions'], ...subscriptions.map(s => [s.id, s.name])]} /></label>
        </div>
        <Foot form={form} />
      </form>
    </Card>
  );
}

function Notifications({ teams, email, notices, deliveries }) {
  return (
    <div className="stack">
      <div className="grid g2" style={{ alignItems: 'start' }}>
        <Teams key={JSON.stringify(teams)} teams={teams} />
        <Email key={`e${JSON.stringify(email)}`} email={email} />
      </div>
      <Notices key={JSON.stringify(notices)} notices={notices} on={{ teams: teams.enabled, email: email.enabled }} />
      {deliveries.length > 0 && (
        <Card icon="clock" title="Recent messages">
          <Table columns={[{ head: 'Message' }, { head: 'To', width: 6 }, { head: 'State', width: 8.5 }, { head: 'Problem', width: 18, priority: 2 }, { head: 'When', width: 6.5, priority: 3 }]}
            rows={deliveries.map(d => ({ key: d.id, cells: [<span className="trunc blk" title={d.title}>{d.title}</span>, d.channel === 'teams' ? 'Teams' : 'Email', <Status tone={{ sent: 'ok', failed: 'bad', waiting: d.problem ? 'warn' : 'info' }[d.state]}>{{ sent: 'Sent', failed: 'Failed', waiting: d.problem ? 'Retrying' : 'Waiting' }[d.state]}</Status>, <span className="trunc blk dim" title={d.problem}>{d.problem}</span>, `${age(d.at)} ago`] }))} />
        </Card>
      )}
    </div>
  );
}

function Teams({ teams: t }) {
  const form = useSection('teams', { enabled: t.enabled, webhook: '' });
  const { value: v, set } = form;
  return (
    <Card icon="bell" title="Microsoft Teams" right={<Status tone={t.enabled ? 'ok' : 'idle'} plate>{t.enabled ? 'On' : 'Off'}</Status>}>
      <form onSubmit={form.save}>
        <Toggle on={v.enabled} onChange={enabled => set({ enabled })} label="Post to a Teams channel" />
        <details className="help">
          <summary>Where do I get the webhook?</summary>
          <ol><li>In Teams, open the menu of the channel and choose Workflows.</li><li>Pick the template that posts to a channel when a webhook request is received.</li><li>Finish the steps and copy the address it shows.</li></ol>
        </details>
        <label className="f">Webhook address<Secret stored={t.hasWebhook} value={v.webhook} onChange={e => set({ webhook: e.target.value })} /><small>{t.host ? `Now posting to ${t.host}. ` : ''}Anyone with this address can post, so it is stored encrypted and not shown again.</small></label>
        <Foot form={form}><Test channel="teams" dirty={form.dirty} ready={t.hasWebhook} /></Foot>
      </form>
    </Card>
  );
}

const PORTS = { starttls: 587, tls: 465, none: 25 };
function Email({ email: m }) {
  const form = useSection('email', { enabled: m.enabled, host: m.host || '', port: m.port, security: m.security, user: m.user || '', password: '', from: m.from || '', to: m.to.join(', ') }, v => ({ ...v, port: Number(v.port), from: v.from.trim() || null, to: list(v.to) }));
  const { value: v, set } = form;
  const secure = security => set({ security, ...(Object.values(PORTS).includes(Number(v.port)) ? { port: PORTS[security] } : {}) });
  return (
    <Card icon="forward" title="Email" right={<Status tone={m.enabled ? 'ok' : 'idle'} plate>{m.enabled ? 'On' : 'Off'}</Status>}>
      <form onSubmit={form.save}>
        <Toggle on={v.enabled} onChange={enabled => set({ enabled })} label="Send email" />
        <label className="f">Mail server<input className="in" value={v.host} onChange={e => set({ host: e.target.value.trim() })} placeholder="smtp.example.com" autoComplete="off" spellCheck="false" /></label>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <label className="f">Encryption<Select value={v.security} onChange={secure} label="Encryption" options={[['starttls', 'STARTTLS'], ['tls', 'TLS'], ['none', 'None, without a password']]} /></label>
          <label className="f">Port<input className="in" type="number" min="1" max="65535" value={v.port} onChange={e => set({ port: e.target.value })} required /></label>
          <label className="f">User name, optional<input className="in" value={v.user} onChange={e => set({ user: e.target.value })} autoComplete="off" spellCheck="false" /></label>
          <label className="f">Password<Secret stored={m.hasPassword} value={v.password} onChange={e => set({ password: e.target.value })} disabled={!v.user} /></label>
        </div>
        <label className="f">From<input className="in" type="email" value={v.from} onChange={e => set({ from: e.target.value })} placeholder="kro@example.com" autoComplete="off" /></label>
        <label className="f">Send to<input className="in" value={v.to} onChange={e => set({ to: e.target.value })} placeholder="platform-team@example.com" autoComplete="off" spellCheck="false" /><small>Separate several addresses with commas. Answers to a request go to the person who asked.</small></label>
        <Foot form={form}><Test channel="email" dirty={form.dirty} ready={m.host && m.to.length > 0} /></Foot>
      </form>
    </Card>
  );
}

const EVENTS = [['critical', 'Critical alerts', 'Something is failing in a cluster, or its token is about to end'], ['warning', 'Warning alerts', 'Can be many in busy clusters'], ['requests', 'Access requests', 'Somebody asks for access'], ['savings', 'Cost and optimization', 'A policy changed something, or a subscription is over its budget'], ['changes', 'Changes to the console', 'Grants, settings, subscriptions and clusters']];
function Notices({ notices, on }) {
  const form = useSection('notices', { address: notices.address || location.origin, events: Object.fromEntries(EVENTS.map(([e]) => [e, notices.events[e] || []])) });
  const { value: v, set } = form;
  const flip = (event, channel) => set({ events: { ...v.events, [event]: ['teams', 'email'].filter(c => (c === channel ? !v.events[event].includes(c) : v.events[event].includes(c))) } });
  const box = (event, channel, name) => <input type="checkbox" checked={v.events[event].includes(channel)} onChange={() => flip(event, channel)} aria-label={`${name} by ${channel === 'teams' ? 'Teams' : 'email'}`} />;
  return (
    <Card icon="list" title="What to send">
      <form onSubmit={form.save}>
        <Table columns={[{ head: 'Event' }, { head: on.teams ? 'Teams' : 'Teams (off)', width: 7.5 }, { head: on.email ? 'Email' : 'Email (off)', width: 7.5 }]}
          rows={EVENTS.map(([e, name, detail]) => ({ key: e, cells: [<><b className="blk">{name}</b><span className="dim3">{detail}</span></>, box(e, 'teams', name), box(e, 'email', name)] }))} />
        <label className="f" style={{ marginTop: '1.125rem', maxWidth: '32rem' }}>Address of this console<input className="in" type="url" value={v.address} onChange={e => set({ address: e.target.value })} /><small>Messages link here.</small></label>
        <div className="row"><button type="submit" className="btn pri" disabled={(!form.dirty && !!notices.address) || form.busy}>Save</button></div>
        {form.error && <div role="alert" style={{ marginTop: '.875rem' }}><Note tone="bad">{form.error}</Note></div>}
      </form>
    </Card>
  );
}

function Requests(props) {
  return <Asking key={JSON.stringify(props.requests)} {...props} />;
}
function Asking({ requests, people, groups }) {
  const form = useSection('requests', { enabled: requests.enabled, only: requests.who.length > 0, who: requests.who }, v => ({ enabled: v.enabled, who: v.only ? v.who : [] }));
  const { value: v, set } = form;
  const [typed, setTyped] = useState('');
  const known = [...groups.map(g => [`group:${g}`, g, 'Group']), ...people.map(p => [`user:${p.id}`, p.name, 'Person'])];
  const add = who => who && !v.who.includes(who) && set({ who: [...v.who, who] });
  const addTyped = () => {
    if (typed.trim()) add(`group:${typed.trim()}`);
    setTyped('');
  };
  const empty = v.enabled && v.only && !v.who.length;
  return (
    <div className="grid g21">
      <Card icon="key" title="Who may request access">
        <form onSubmit={form.save}>
          <Toggle on={v.enabled} onChange={enabled => set({ enabled })} label="Allow access requests" detail="A refused button then offers Request access, and administrators are notified" />
          {v.enabled && (
            <>
              <div className="grid g2" style={{ margin: '1rem 0' }}>
                <button type="button" className={`pick ${v.only ? '' : 'on'}`} aria-pressed={!v.only} onClick={() => set({ only: false })}><div className="sp"><b>Everyone</b><span>Anyone who can sign in</span></div></button>
                <button type="button" className={`pick ${v.only ? 'on' : ''}`} aria-pressed={v.only} onClick={() => set({ only: true })}><div className="sp"><b>Only these teams and people</b><span>Nobody else sees the option</span></div></button>
              </div>
              {v.only && (
                <>
                  <div className="who2">{v.who.map(w => {
                    const [, name = w.slice(w.indexOf(':') + 1), type = w.startsWith('group:') ? 'Group' : 'Person'] = known.find(k => k[0] === w) || [];
                    return <span className="pill" key={w}><Icon name={type === 'Group' ? 'org' : 'user'} />{name}<button type="button" onClick={() => set({ who: v.who.filter(x => x !== w) })} aria-label={`Remove ${name}`}><Icon name="x" /></button></span>;
                  })}{!v.who.length && <span className="dim">Nobody is chosen yet.</span>}</div>
                  <div className="grid g2" style={{ gap: '0 1rem' }}>
                    <label className="f">Add a team or person<Select value="" onChange={add} label="Add a team or person" options={[['', 'Choose'], ...known.filter(k => !v.who.includes(k[0])).map(k => [k[0], `${k[1]} (${k[2].toLowerCase()})`])]} /></label>
                    <div><label className="f">Or type a team<span className="row nw" style={{ marginTop: '.4375rem' }}><input className="in" style={{ flex: 1, minWidth: 0 }} value={typed} onChange={e => setTyped(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); addTyped(); } }} placeholder="github:my-company/platform" spellCheck="false" /><Button onClick={addTyped} disabled={!typed.trim()}>Add</Button></span><small>For a team nobody has signed in from yet.</small></label></div>
                  </div>
                </>
              )}
            </>
          )}
          <div style={{ marginTop: '1rem' }}>{form.error && <div role="alert" style={{ marginBottom: '.875rem' }}><Note tone="bad">{form.error}</Note></div>}<Button type="submit" className="pri" disabled={!form.dirty || form.busy} deny={empty && 'Add at least one team or person.'}>Save</Button></div>
        </form>
      </Card>
      <Card icon="info" title="How it works">
        <ol className="how"><li>Someone presses a button they may not use and chooses Request access.</li><li>Teams and email tell the administrators. The request also waits under Access, Requests.</li><li>Whoever manages access for that subscription or cluster approves or denies it. Nobody can answer their own request.</li><li>Approving creates a grant that ends on its own when a time was chosen.</li></ol>
      </Card>
    </div>
  );
}
