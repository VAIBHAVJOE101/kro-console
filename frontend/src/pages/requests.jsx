import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { api } from '../api/client.js';
import { useCluster, useFleet, useRefresh, useSession } from '../api/hooks.js';
import { closeModal, confirm, ModalHead, openModal, toast } from '../components/overlay.jsx';
import { Avatar, Button, Card, Empty, Failed, Note, Select, Skeleton, Status, Table } from '../components/ui.jsx';
import { needOf, scopeText, suggestRole } from '../lib/access.js';
import { age, plural } from '../lib/format.js';
import { parsePath } from '../layout/navigation.js';

/** Asking for access, and answering. Used by the Access page, the notifications and every refused button. */
export const useRequests = () => useQuery({ queryKey: ['requests'], queryFn: () => api.get('/requests'), refetchInterval: 15_000 });
export const toAnswer = overview => (overview?.requests || []).filter(r => r.mayAnswer);

const HOURS = [['4', '4 hours'], ['24', '1 day'], ['168', '7 days'], ['720', '30 days'], ['', 'No end date']];
export const forHow = hours => (!hours ? 'No end date' : hours % 24 ? plural(hours, 'hour') : plural(hours / 24, 'day'));
const hourOptions = hours => (hours && !HOURS.some(h => h[0] === String(hours)) ? [[String(hours), forHow(hours)], ...HOURS] : HOURS);

/** The place a person was at when something was refused. */
const here = () => {
  const at = parsePath(location.hash.slice(1).split('?')[0]);
  return at.page === 'cluster' ? { cluster: at.cluster, ...(at.ns ? { ns: at.ns } : {}), name: at.name } : {};
};

/** What a refused button offers when this person may request access. */
export function offerRequest(text) {
  const need = needOf(text);
  if (!need) return undefined;
  const place = here();
  const { name, ...scope } = need.everywhere ? {} : place;
  return { label: 'Request access', run: () => openRequest({ need, scope, wanted: [need.label, name && `on ${name}`].filter(Boolean).join(' ') }) };
}

export const openRequest = (start = {}) => openModal(<RequestDialog {...start} />, { label: 'Request access' });

function RequestDialog({ need, scope: start = {}, wanted }) {
  const overview = useRequests();
  return (
    <>
      <ModalHead title="Request access" sub={wanted ? `You want to: ${wanted}` : 'An administrator is notified and decides.'} />
      {overview.data ? <RequestForm need={need} start={start} wanted={wanted} {...overview.data} /> : <div className="mb">{overview.error ? <Failed error={overview.error} /> : <Skeleton height="14rem" />}</div>}
    </>
  );
}

function RequestForm({ need, start, wanted, roles, subscriptions }) {
  const refresh = useRefresh();
  const clusters = useFleet().data?.clusters || [];
  const [role, setRole] = useState(() => suggestRole(roles, need)?.id || '');
  const [scope, setScope] = useState({ sub: clusters.find(c => c.id === start.cluster)?.subscription || '', cluster: '', ns: '', ...start });
  const [hours, setHours] = useState('24');
  const [reason, setReason] = useState('');
  const [state, setState] = useState({});
  const namespaces = useCluster(clusters.some(c => c.id === scope.cluster) ? scope.cluster : '').data?.namespaces || [];
  const send = async e => {
    e.preventDefault();
    setState({ busy: true });
    try {
      await api.post('/requests', { role, scope: Object.fromEntries(Object.entries(scope).map(([k, v]) => [k, v.trim()]).filter(x => x[1])), hours: Number(hours) || null, wanted: wanted?.slice(0, 300), reason: reason.trim() });
      closeModal();
      toast('ok', 'Request sent. You see the answer on the Access page.', true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <form onSubmit={send} style={{ display: 'contents' }}>
      <div className="mb">
        <label className="f">Role<Select value={role} onChange={setRole} label="Role" options={roles.map(r => [r.id, r.name])} /><small>{roles.find(r => r.id === role)?.description}</small></label>
        <div className="grid g2" style={{ gap: '0 1rem' }}>
          <label className="f">Subscription<Select value={scope.sub} onChange={sub => setScope({ sub, cluster: '', ns: '' })} label="Subscription" options={[['', 'Whole organization'], ...subscriptions.map(s => [s.id, s.name])]} /></label>
          <label className="f">Cluster<Select value={scope.cluster} onChange={cluster => setScope({ ...scope, cluster, ns: '' })} label="Cluster" disabled={!scope.sub} options={[['', 'All clusters'], ...clusters.filter(c => c.subscription === scope.sub).map(c => c.id)]} /></label>
          <label className="f">Namespace<input className="in" value={scope.ns} onChange={e => setScope({ ...scope, ns: e.target.value })} placeholder="All namespaces" disabled={!scope.cluster} list="request-namespaces" spellCheck="false" maxLength="63" /></label>
          <datalist id="request-namespaces">{namespaces.map(n => <option key={n} value={n} />)}</datalist>
          <label className="f">For<Select value={hours} onChange={setHours} label="For how long" options={HOURS} /></label>
        </div>
        <label className="f" style={{ margin: 0 }}>Reason<textarea className="in" rows="3" value={reason} onChange={e => setReason(e.target.value)} required maxLength="500" placeholder="What you need to do, and why" /></label>
        {state.error && <div role="alert" style={{ marginTop: '.75rem' }}><Note tone="bad">{state.error}</Note></div>}
      </div>
      <div className="mf"><Button onClick={closeModal}>Cancel</Button><button type="submit" className="btn pri" disabled={state.busy || !role || !reason.trim()}>Send request</button></div>
    </form>
  );
}

function useAnswers(overview) {
  const refresh = useRefresh();
  const { roles, subscriptions } = overview;
  const facts = r => <p><b>{r.personName}</b> asks for {roles.find(x => x.id === r.role)?.name || r.role} on {scopeText(r.scope, subscriptions)}. “{r.reason}”</p>;
  const done = text => {
    toast('ok', text, true);
    refresh();
  };
  return {
    approve: r => confirm({
      title: 'Approve this request?', action: 'Approve',
      body: (
        <>
          {facts(r)}
          <div className="grid g2" style={{ gap: '0 1rem' }}>
            <label className="f">Role<select className="in" name="role" defaultValue={r.role}>{roles.map(x => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
            <label className="f">For<select className="in" name="hours" defaultValue={r.hours || ''}>{hourOptions(r.hours).map(([v, text]) => <option key={v} value={v}>{text}</option>)}</select></label>
          </div>
          <label className="f">Message, optional<input className="in" name="answer" maxLength="500" /></label>
        </>
      ),
      run: async form => {
        await api.post(`/requests/${r.id}/approve`, { role: form.get('role'), hours: Number(form.get('hours')) || null, answer: form.get('answer') });
        done(`${r.personName} has access now`);
      },
    }),
    deny: r => confirm({
      title: 'Deny this request?', action: 'Deny', danger: true,
      body: <>{facts(r)}<label className="f">Why<input className="in" name="answer" required maxLength="500" placeholder="The person sees this" autoFocus /></label></>,
      run: async form => {
        await api.post(`/requests/${r.id}/deny`, { answer: form.get('answer') });
        done('Request denied');
      },
    }),
    withdraw: async r => {
      try {
        await api.delete(`/requests/${r.id}`);
        done('Request withdrawn');
      } catch (e) {
        toast('bad', e.message);
      }
    },
  };
}

const STATES = { waiting: ['info', 'Waiting'], approved: ['ok', 'Approved'], denied: ['bad', 'Denied'], withdrawn: ['idle', 'Withdrawn'] };

export function Requests() {
  const overview = useRequests();
  const session = useSession().data;
  if (overview.error && !overview.data) return <Failed error={overview.error} retry={overview.refetch} />;
  if (!overview.data) return <Skeleton height="16rem" className="r" />;
  return <RequestLists overview={overview.data} mayRequest={session?.mayRequest} />;
}

function RequestLists({ overview, mayRequest }) {
  const { approve, deny, withdraw } = useAnswers(overview);
  const { requests, roles, subscriptions } = overview;
  const waiting = requests.filter(r => r.request.state === 'waiting');
  const decided = requests.filter(r => r.request.state !== 'waiting');
  const what = r => <>{roles.find(x => x.id === r.role)?.name || r.role}<span className="dim3"> on {scopeText(r.scope, subscriptions)}</span></>;
  return (
    <div className="stack">
      <Card icon="key" title="Waiting for an answer" sub={plural(waiting.length, 'request')} right={mayRequest && <Button icon="plus" className="sm" onClick={() => openRequest()}>Request access</Button>}>
        {!waiting.length && <Empty title="Nothing is waiting">{mayRequest ? 'If a button is not available to you, press it and choose Request access.' : 'New requests show up here.'}</Empty>}
        {waiting.map(({ request: r, mine, mayAnswer }) => (
          <div className="li rq" key={r.id}>
            <Avatar person={{ id: r.person, name: r.personName }} />
            <div className="sp">
              <div><b>{mine ? 'You' : r.personName}</b> {mine ? 'ask' : 'asks'} for {what(r)}</div>
              <div className="rqr">{r.reason}</div>
              <div className="meta"><span>{forHow(r.hours)}</span>{r.wanted && <span>Wants to: {r.wanted}</span>}<span>{age(r.at)} ago</span></div>
            </div>
            <div className="row nw">
              {mayAnswer && <><Button className="sm" onClick={() => deny(r)}>Deny</Button><Button className="sm pri" onClick={() => approve(r)}>Approve</Button></>}
              {mine && <Button className="sm" onClick={() => withdraw(r)}>Withdraw</Button>}
            </div>
          </div>
        ))}
      </Card>
      {decided.length > 0 && (
        <Card icon="list" title="Answered">
          <Table columns={[{ head: 'Request' }, { head: 'Result', width: 8.5 }, { head: 'Answer', width: 18, priority: 2 }, { head: 'When', width: 6.5, priority: 3 }]}
            rows={decided.map(({ request: r, mine }) => ({ key: r.id, cells: [
              <div title={r.reason}><b className="trunc blk">{mine ? 'You' : r.personName}</b><div className="trunc">{what(r)}</div></div>, <Status tone={STATES[r.state][0]}>{STATES[r.state][1]}</Status>,
              <><span className="trunc blk" title={r.answer}>{r.answer || <span className="dim3">No message</span>}</span><span className="dim3">{r.state === 'withdrawn' ? '' : r.decidedBy}</span></>, `${age(r.decidedAt)} ago`,
            ] }))} />
        </Card>
      )}
    </div>
  );
}
