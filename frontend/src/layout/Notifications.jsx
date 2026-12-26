import { useAccess, useAlerts, useAudit, useSession } from '../api/hooks.js';
import { Icon } from '../components/Icon.jsx';
import { closeMenu } from '../components/overlay.jsx';
import { Avatar } from '../components/ui.jsx';
import { openAlert, SeverityTile, useAlertActions } from '../pages/alerts.jsx';
import { toAnswer, useRequests } from '../pages/requests.jsx';
import { age, DAY } from '../lib/format.js';

export const objectLine = e => [e.cluster, e.namespace, e.name].filter(Boolean).join(' › ');

export function Notifications() {
  const alerts = (useAlerts().data || []).filter(a => a.alert.state !== 'resolved').toSorted((a, b) => (a.alert.state !== 'firing') - (b.alert.state !== 'firing'));
  const { change } = useAlertActions();
  const me = useSession().data?.person.id;
  const reads = useAccess().platform('audit');
  const recent = useAudit({ range: 7 * DAY, type: 'change' }, 20).data || [];
  const asks = toAnswer(useRequests().data);
  const others = recent.filter(x => x.event.userId !== me).slice(0, 4);
  return (
    <>
      <div className="row nw nh"><h2>Notifications</h2><span className="sp" /><a href="#/monitoring/alerts" onClick={() => closeMenu()}>All alerts</a></div>
      {asks.length > 0 && (
        <>
          <div className="mt">Access requests</div>
          {asks.slice(0, 3).map(({ request: r }) => <div className="ni" key={r.id}><Avatar person={{ id: r.person, name: r.personName }} /><div className="sp"><a className="link k" href="#/access/requests" onClick={() => closeMenu()}>{r.personName} requests access</a><div className="dim3 trunc">{r.reason}</div></div><span className="dim3 nowrap">{age(r.at)}</span></div>)}
        </>
      )}
      <div className="mt">Alerts</div>
      {!alerts.length && <div className="ni"><span className="dim">Nothing is firing.</span></div>}
      {alerts.slice(0, 5).map(({ alert: a, mayChange }) => (
        <div className={`ni ${a.state === 'firing' ? '' : 'seen'}`} key={`${a.cluster}/${a.id}`}>
          <SeverityTile severity={a.severity} />
          <div className="sp"><button type="button" className="link k" onClick={() => openAlert(a)}>{a.title}</button><div className="meta"><span>{a.cluster}</span><span>{age(a.since)}</span></div></div>
          {a.state === 'firing' && mayChange && <button type="button" className="btn ghost ic sm" onClick={() => change(a, 'acknowledge')} title="Acknowledge" aria-label={`Acknowledge ${a.title}`}><Icon name="check" /></button>}
        </div>
      ))}
      {reads && others.length > 0 && (
        <>
          <div className="mt">Changes by others</div>
          {others.map(({ id, event: e }) => <div className="ni" key={id}><Avatar person={{ id: e.userId, name: e.who }} /><div className="sp"><b>{e.action}</b><div className="dim3 trunc">{e.who}, {objectLine(e)}</div></div><span className="dim3 nowrap">{age(e.at)}</span></div>)}
        </>
      )}
    </>
  );
}
