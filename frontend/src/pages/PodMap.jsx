import { memo, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { Card, Empty, Segments } from '../components/ui.jsx';
import { plural } from '../lib/format.js';
import { memoryLimit, objectPath, poolOf, TONES } from '../lib/kinds.js';

const R = 9.5;
const WIDTH = R * Math.sqrt(3);
const hexagon = (x, y) => Array.from({ length: 6 }, (_, i) => {
  const a = (Math.PI / 3) * i + Math.PI / 6;
  return `${(x + (R - 2) * Math.cos(a)).toFixed(1)},${(y + (R - 2) * Math.sin(a)).toFixed(1)}`;
}).join(' ');
const STATUS_KEY = [['ok', 'Running'], ['info', 'Starting'], ['warn', 'Pending'], ['bad', 'Failing'], ['idle', 'Completed']].map(([t, name]) => [TONES[t].color, name]);
const shade = percent => `color-mix(in srgb,var(--s1) ${Math.max(14, Math.min(100, percent * 1.15)).toFixed(0)}%,var(--panel))`;
const MEMORY_KEY = [[shade(15), 'Low share of memory limit'], ['var(--s1)', 'High'], ['var(--bad)', '90% or more']];

/** Every pod as one hexagon, so a failing group stands out before any number is read. */
export const PodMap = memo(function PodMap({ cluster, kind, pods, nodes, usage }) {
  const navigate = useNavigate();
  const [group, setGroup] = useState('ns');
  const [color, setColor] = useState('status');
  const pools = useMemo(() => Object.fromEntries(nodes.map(n => [n.metadata.name, poolOf(n)])), [nodes]);
  const groups = Object.entries(Object.groupBy(pods, p => (group === 'ns' ? p.metadata.namespace : p.spec.nodeName ? `${pools[p.spec.nodeName] || 'Unknown'} pool` : 'Not scheduled'))).toSorted((a, b) => b[1].length - a[1].length);
  const controls = (
    <div className="row">
      {nodes.length > 0 && <Segments value={group} onChange={setGroup} options={[['ns', 'Namespace'], ['pool', 'Node pool']]} label="Group pods by" />}
      <Segments value={color} onChange={setColor} options={[['status', 'Status'], ['mem', 'Memory']]} label="Color pods by" />
    </div>
  );
  return (
    <Card title="Pod map" sub={plural(pods.length, 'pod')} right={controls}>
      {!pods.length && <Empty title="No pods">Pods you may see appear here.</Empty>}
      <div className="pmap">
        {groups.map(([name, list]) => {
          const columns = Math.max(3, Math.ceil(Math.sqrt(list.length * 1.5)));
          const w = (columns + 0.5) * WIDTH + 4;
          const h = Math.ceil(list.length / columns) * R * 1.5 + R * 0.5 + 4;
          return (
            <div className="pg" key={name}>
              <svg viewBox={`0 0 ${w.toFixed(1)} ${h.toFixed(1)}`} style={{ width: `${((w * 1.3) / 16).toFixed(2)}rem` }} role="img" aria-label={`${name}: ${plural(list.length, 'pod')}`}>
                {list.map((p, i) => {
                  const row = Math.floor(i / columns);
                  const [tone, text] = kind.status(p);
                  const limit = memoryLimit(p);
                  const used = usage?.pods[`${p.metadata.namespace}/${p.metadata.name}`]?.mem;
                  const percent = limit && used != null ? Math.round((used / limit) * 100) : null;
                  const fill = color === 'status' ? TONES[tone].color : percent == null ? 'var(--idle)' : percent >= 90 ? 'var(--bad)' : shade(percent);
                  return (
                    <polygon key={p.metadata.uid} points={hexagon(((i % columns) + 0.5 + (row % 2 ? 0.5 : 0)) * WIDTH + 2, row * R * 1.5 + R + 2)} style={{ fill, stroke: fill }} onClick={() => navigate(objectPath(cluster, 'pods', p), { state: { back: `/c/${cluster}` } })}>
                      <title>{`${p.metadata.name}: ${text}${percent == null ? '' : `, ${percent}% of memory limit`}`}</title>
                    </polygon>
                  );
                })}
              </svg>
              <div><b>{name}</b> <span className="num dim3">{list.length}</span></div>
            </div>
          );
        })}
      </div>
      <div className="lg" style={{ margin: '1.25rem 0 0' }}>{(color === 'status' ? STATUS_KEY : MEMORY_KEY).map(([c, name]) => <span key={name}><i style={{ background: c }} />{name}</span>)}</div>
    </Card>
  );
});
