import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useAlerts, useMetrics, useRefresh } from '../api/hooks.js';
import { LineChart } from '../components/charts.jsx';
import { closeMenu, closeModal, ModalHead, openModal, toast } from '../components/overlay.jsx';
import { Button, Note, Tile } from '../components/ui.jsx';
import { age, METRICS } from '../lib/format.js';
import { notAllowed } from '../lib/access.js';

export const SEVERITIES = ['critical', 'warning', 'info'];
export const SEVERITY = { critical: 'Critical', warning: 'Warning', info: 'Info' };
const STATE = { firing: 'Firing', acknowledged: 'Acknowledged', silenced: 'Silenced', resolved: 'Resolved' };
export const SeverityTile = ({ severity }) => <Tile icon={severity === 'warning' ? 'warn' : 'bad'} tint={{ critical: 'red', warning: 'amb', info: 'sky' }[severity]} />;
export const SeverityName = ({ severity }) => <span className={severity === 'critical' ? 'up' : ''}>{SEVERITY[severity]}</span>;
export const bySeverity = (a, b) => SEVERITIES.indexOf(a.alert.severity) - SEVERITIES.indexOf(b.alert.severity) || b.alert.since.localeCompare(a.alert.since);
export const NO_ALERT_ACCESS = notAllowed('alerts');

export const openAlert = a => {
  closeMenu();
  openModal(<AlertDetails id={a.id} cluster={a.cluster} />, { size: 'w', label: a.title });
};

export function useAlertActions() {
  const refresh = useRefresh();
  /** what is acknowledge or silence */
  const change = async (a, what) => {
    try {
      await api.post(`/alerts/${a.cluster}/${what}`, { id: a.id });
      toast('ok', what === 'silence' ? 'Alert silenced for 2 hours' : 'Alert acknowledged', true);
      refresh();
    } catch (e) {
      toast('bad', e.message);
    }
  };
  return { change };
}

const Stat = ({ label, children }) => <div><span>{label}</span><b className="trunc blk">{children}</b></div>;
function AlertDetails({ id, cluster }) {
  const navigate = useNavigate();
  const { change } = useAlertActions();
  const found = useAlerts().data?.find(x => x.alert.id === id && x.alert.cluster === cluster);
  const metric = found?.alert.metric;
  const measured = useMetrics(metric ? [metric] : [], metric ? [cluster] : [], 3600);
  if (!found) return <><ModalHead title="This alert is gone" /><div className="mb">It was removed together with its rule or cluster.</div></>;
  const { alert: a, mayChange } = found;
  const deny = mayChange ? undefined : NO_ALERT_ACCESS;
  const steps = [
    ...a.timeline,
    { at: a.since, icon: 'bell', tone: a.severity === 'critical' ? 'red' : 'amb', title: 'Alert fired', detail: `Rule ${a.rule}` },
    a.changedBy && { at: a.changedAt, icon: 'user', tone: 'vio', title: `${a.state === 'silenced' ? 'Silenced for 2 hours' : 'Acknowledged'} by ${a.changedBy}` },
    a.endedAt && { at: a.endedAt, icon: 'ok', tone: 'grn', title: 'Resolved' },
  ].filter(Boolean);
  const go = () => {
    const [key, ns, name] = a.target;
    closeModal();
    navigate(`/c/${a.cluster}/r/${key}${name ? `/${ns || '-'}/${encodeURIComponent(name)}` : ''}`);
  };
  const info = METRICS[metric];
  return (
    <>
      <ModalHead title={a.title} sub={a.summary} />
      <div className="mb">
        <div className="astat">
          <Stat label="Severity"><SeverityName severity={a.severity} /></Stat><Stat label="Status">{STATE[a.state]}</Stat>
          {a.endedAt ? <Stat label="Resolved">{age(a.endedAt)} ago</Stat> : <Stat label="Open for">{age(a.since)}</Stat>}
          <Stat label="Where">{a.cluster} {a.namespace && <span className="dim3">{a.namespace}</span>}</Stat>
        </div>
        <div className="agrid">
          {info && <section><h3>{info.title}, last hour</h3><LineChart title={info.title} height={230} max={info.max} threshold={info.threshold} format={info.format} loading={measured.isPending} series={[{ name: info.title, color: 'var(--s1)', data: measured.data?.[metric]?.[cluster] }]} /></section>}
          <section>
            <h3>Timeline</h3>
            <div className="tl tl2">{steps.map((s, i) => <div className="row nw" key={i}><Tile icon={s.icon} tint={s.tone} className="sm" /><div className="sp"><b>{s.title}</b>{s.detail && <div className="dim3">{s.detail}</div>}</div><span className="dim3 nowrap">{age(s.at)} ago</span></div>)}</div>
          </section>
        </div>
        {a.state !== 'resolved' && a.advice && <Note><b>What to do</b><br />{a.advice}</Note>}
      </div>
      <div className="mf">
        {a.state === 'firing' && <Button onClick={() => change(a, 'acknowledge')} deny={deny}>Acknowledge</Button>}
        {['firing', 'acknowledged'].includes(a.state) && <Button onClick={() => change(a, 'silence')} deny={deny}>Silence</Button>}
        {a.target?.length > 0 && <Button className="pri" onClick={go}>{a.action || 'Open the object'}</Button>}
      </div>
    </>
  );
}
