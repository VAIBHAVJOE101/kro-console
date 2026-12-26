import { useState } from 'react';
import { useCluster } from '../api/hooks.js';
import { Stack } from '../components/charts.jsx';
import { Button, Empty, Failed, PageSkeleton, Search, Segments, Table, Tile } from '../components/ui.jsx';
import { useActions } from '../lib/actions.jsx';
import { CATEGORIES, kindIcon, kindTint } from '../lib/kinds.js';

export function ApiResources({ cluster }) {
  const [search, setSearch] = useState('');
  const [source, setSource] = useState('');
  const detail = useCluster(cluster);
  const { create, denyCreate } = useActions(cluster);
  if (detail.error && !detail.data) return <Failed error={detail.error} retry={detail.refetch} />;
  if (!detail.data) return <PageSkeleton />;
  const { kinds } = detail.data;
  const custom = k => k.category === 'Custom resources';
  const q = search.toLowerCase();
  const shown = kinds.filter(k => (!q || `${k.kind} ${k.key} ${k.group}/${k.version} ${k.shortName}`.toLowerCase().includes(q)) && (!source || (source === 'custom') === custom(k)));
  const definition = detail.data.kinds.find(k => k.kind === 'CustomResourceDefinition');
  const counts = CATEGORIES.map(([name], i) => [kinds.filter(k => k.category === name || (custom({ category: name }) && k.category === 'Definitions')).length, `var(--s${i + 1})`, name]);
  return (
    <div className="ex">
      <div className="exh">
        <div><div className="crumb"><a href={`#/c/${cluster}`}>{cluster}</a><span>/</span><span>API resources</span></div><h1>API resources</h1><p className="dim">{kinds.length} kinds discovered on this cluster, {kinds.filter(custom).length} from custom resource definitions.</p></div><span className="sp" />
        <Search value={search} onChange={setSearch} placeholder="Filter kinds and groups" /><Segments value={source} onChange={setSource} options={[['', 'All'], ['built', 'Built in'], ['custom', 'Custom']]} label="Source" />
        <Button icon="restart" onClick={() => detail.refetch()}>Rediscover</Button>
        {definition && <Button icon="plus" className="pri" onClick={() => create(definition)} deny={denyCreate(definition)}>Create CRD</Button>}
      </div>
      <div className="xs"><div className="xc w"><div className="row nw"><b>Kinds by category</b><span className="sp" /><span className="num dim3">{kinds.length}</span></div><Stack parts={counts} /><div className="lg">{counts.map(([n, color, name]) => <span key={name}><i style={{ background: color }} />{name} <b className="num">{n}</b></span>)}</div></div></div>
      <div className="xt">
        {!shown.length ? <Empty title="No kinds match">Try a shorter filter.</Empty> : (
          <Table columns={[{ head: 'Kind' }, { head: 'API version', width: 19, priority: 2 }, { head: 'Scope', width: 8.5, priority: 3 }, { head: 'Source', width: 7 }, { head: 'Objects', width: 6.25, right: true, priority: 2 }]}
            rows={shown.map(k => ({ key: k.key, cells: [
              <a href={`#/c/${cluster}/r/${k.key}`} className="row nw" style={{ gap: '.6875rem', color: 'var(--ink)' }}><Tile icon={kindIcon(k)} tint={kindTint(k)} className="sm" /><span className="trunc">{k.kind}</span></a>,
              <span className="mono trunc blk dim">{k.group ? `${k.group}/${k.version}` : k.version}</span>, k.namespaced ? 'Namespaced' : 'Cluster', custom(k) ? <span className="pill info">CRD</span> : <span className="pill">Built in</span>, k.count,
            ] }))} />
        )}
      </div>
    </div>
  );
}
