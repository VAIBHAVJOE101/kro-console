import { rows, useAccess, useList, useTraffic } from '../api/hooks.js';
import { LineChart } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { Button, Code, copyText, Facts, Note, RangePicker } from '../components/ui.jsx';
import { count, METRICS } from '../lib/format.js';
import { ROUTES } from '../lib/serviceMap.js';
import { view } from '../lib/store.js';
import { GROUP_NOTE, KEDA, podMonitor, reached } from '../lib/traffic.js';

const size = v => (v >= 1024 ? `${(v / 1024).toFixed(1)} MB/s` : `${Math.round(v)} KB/s`);

const Snippet = ({ text }) => <div className="snip"><pre className="diff"><Code text={text.trimEnd()} /></pre><Button icon="copy" className="sm" onClick={() => copyText(text)}>Copy</Button></div>;
export const Way = ({ title, badge, children, open }) => <details className="way" open={open}><summary><b>{title}</b>{badge && <span className="pill">{badge}</span>}</summary><div>{children}</div></details>;

/** Ways to get request figures for a workload nobody measures. */
function RequestWays({ o, mesh }) {
  return (
    <>
      <Way title="Let the application report them" badge="Best detail" open>
        <p>For Spring Boot, add Actuator and <span className="mono">micrometer-registry-prometheus</span>, and set <span className="mono">management.endpoints.web.exposure.include=health,prometheus</span>. For p95 also set <span className="mono">management.metrics.distribution.percentiles-histogram.http.server.requests=true</span>. Then apply this, so the Prometheus Operator collects them. Check the port name and path first.</p>
        <Snippet text={podMonitor(o)} />
      </Way>
      <Way title="Use an eBPF agent" badge="No code change">
        <p>OpenTelemetry eBPF Instrumentation or Grafana Beyla runs on each node and measures HTTP and gRPC calls from outside the application, also between services. It needs elevated rights on the nodes. Turn on its Kubernetes labels and let Prometheus scrape it.</p>
      </Way>
      {!mesh && (
        <Way title="Add it to Istio" badge="Restarts pods">
          <p>If this cluster runs Istio with sidecars, label the pod template and the figures appear by themselves. Try it on a test namespace first.</p>
          <Snippet text={`kubectl -n ${o.metadata.namespace} patch ${o.kind.toLowerCase()} ${o.metadata.name} --type merge -p '{"spec":{"template":{"metadata":{"labels":{"sidecar.istio.io/inject":"true"}}}}}'\n`} />
        </Way>
      )}
    </>
  );
}

function QueueWays({ o, queue }) {
  return (
    <>
      <Way title="Let the application report them" badge="Also shows messages per second" open>
        <p>Spring Boot with Actuator, <span className="mono">micrometer-registry-prometheus</span> and Spring Kafka reports lag without more code. Then apply this. Check the port name and path first.</p>
        <Snippet text={podMonitor(o)} />
      </Way>
      <Way title="Run kafka-exporter" badge="No code change">
        <p>One exporter for each Kafka cluster reports the lag of every consumer group. {queue.group ? <>This page then looks for the group <span className="mono">{queue.group}</span>.</> : 'This page also has to know the consumer group:'}</p>
        {!queue.group && <Snippet text={`kubectl -n ${o.metadata.namespace} annotate ${o.kind.toLowerCase()} ${o.metadata.name} ${GROUP_NOTE}=YOUR_GROUP\n`} />}
      </Way>
    </>
  );
}

/** Requests, queue and network of one workload. Only what exists is drawn, and the rest says how to get it. */
export function Traffic({ cluster, o, pods, detail }) {
  const range = view.use(s => s.range);
  const access = useAccess();
  const serves = key => detail.kinds.some(k => k.key === key);
  const [services, routes, ingresses, scalers] = ['services', ROUTES, 'ingresses', KEDA].map(key => rows(useList(cluster, key, serves(key)))); // eslint-disable-line react-hooks/rules-of-hooks -- always the same calls in the same order
  const how = reached(o, { services, routes: [...routes, ...ingresses], scalers, pods });
  const names = pods.map(p => p.metadata.name).toSorted().slice(0, 100);
  const kafka = how.queue?.system === 'Kafka';
  const traffic = useTraffic(cluster, o.metadata.namespace, o.metadata.name, names, kafka ? how.queue.group : '', range);
  const { series = {}, source, prometheus } = traffic.data || {};
  const serving = how.services.length > 0;
  const entries = [
    ...how.hosts.map(h => ['Route', h]),
    ...how.balancers.map(b => ['Own load balancer', `${b.address}, service ${b.service}`]),
    how.queue && ['Reads from', [how.queue.system, how.queue.topic && `topic ${how.queue.topic}`, how.queue.group && `group ${how.queue.group}`].filter(Boolean).join(', ')],
    serving && !how.hosts.length && !how.balancers.length && ['Inside the cluster', how.services.map(s => `${s.metadata.name}.${s.metadata.namespace}`).join(', ')],
    !serving && !how.queue && ['No service', 'Nothing in the cluster sends requests to it by name'],
    source && ['Requests measured by', source],
  ].filter(Boolean);
  const chart = (metric, title, format, extra) => series[metric] && <div key={metric}><h3>{title}</h3><LineChart title={title} height={170} format={format} {...extra} series={[{ name: title, color: 'var(--s1)', data: series[metric] }]} /></div>;
  const noRequests = traffic.data && prometheus && !source && serving;
  const noQueue = traffic.data && prometheus && kafka && !series.lag;
  return (
    <div className="stack">
      <Facts items={entries} />
      <RangePicker value={range} onChange={v => view.set({ range: v })} />
      {traffic.error && <Note tone="bad">{traffic.error.message}</Note>}
      {traffic.data && !prometheus && <NoPrometheus />}
      {chart('rps', 'Requests per second', count)}
      {chart('err', 'Error rate', METRICS.err.format, { threshold: METRICS.err.threshold })}
      {chart('p95', 'p95 latency', METRICS.p95.format)}
      {chart('messages', 'Messages per second', count)}
      {chart('lag', 'Messages waiting', count)}
      <div className="grid g2">{chart('netIn', 'Network in', size)}{chart('netOut', 'Network out', size)}</div>
      {noQueue && <section className="miss"><h3><Icon name="info" />Messages waiting are not measured yet</h3><QueueWays o={o} queue={how.queue} /></section>}
      {noRequests && <section className="miss"><h3><Icon name="info" />Requests are not measured yet</h3><p className="dim">{how.mesh ? 'The pods have an Istio sidecar, but Prometheus has no Istio figures for them. Check that it scrapes the sidecars, or use one of these.' : how.balancers.length && !how.hosts.length ? 'Traffic goes from the load balancer straight to the pods, so no gateway sees it. Choose one of these.' : 'No gateway or mesh sees the requests of this workload. Choose one of these.'}</p><RequestWays o={o} mesh={how.mesh} /></section>}
      {(noRequests || noQueue) && access.platform('settings') && <p className="dim3">Metrics with other names? Change the queries under <a href="#/settings/metrics">Settings, Metrics</a>.</p>}
    </div>
  );
}

export const NoPrometheus = () => <Note>This cluster has no Prometheus address, so there are no charts over time. Someone who may onboard clusters can add it.</Note>;

/** For pages about whole clusters, where the gateway is the only source. */
export function NoGateway({ cluster }) {
  return (
    <div className="miss flat">
      <p className="dim">No gateway reports requests to Prometheus here. That is normal when services call each other directly, read from Kafka or have their own load balancer.</p>
      <Way title="See requests of one application" open><p>Open a deployment and choose <b>Traffic</b>. It shows what is measured for that application, and how to get the rest.{cluster && <> <a href={`#/c/${cluster}/r/deployments`}>Open deployments</a></>}</p></Way>
      <Way title="There is a gateway"><p>An administrator can choose Istio, Traefik or ingress-nginx, or write other queries, under Settings, Metrics.</p></Way>
    </div>
  );
}
