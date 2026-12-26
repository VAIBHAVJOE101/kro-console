/* Bottom dock: logs, kubectl terminal, pod shell and the YAML editor. Tabs survive navigation. */
const Dock = { tabs: [], on: null, h: 320, min: false, side: false, max: false }; // side: docked to the bottom instead of a centered window
let dockN = 0;
function dockOpen(t) {
  const same = t.uniq && Dock.tabs.find(x => x.uniq === t.uniq); if (same) { Dock.on = same.id; Dock.min = false; dockDraw(); return same; }
  t.id = 'd' + ++dockN; t.el = document.createElement('div'); t.el.className = 'dp'; t.el.dataset.dock = t.id; Dock.tabs.push(t); Dock.on = t.id; Dock.min = false; dockDraw(); t.init(t); return t;
}
function dockClose(id, force) {
  const t = Dock.tabs.find(x => x.id === id); if (!t) return;
  if (!force && t.dirty && t.dirty()) return confirmBox({ title: 'Discard your changes?', body: `<p>${esc(t.title)} has edits that are not applied.</p>`, cta: 'Discard', danger: 1, yes: () => dockClose(id, true) });
  if (t.type === 'exec') audit({ act: 'Closed shell', cls: 'session', ...t.at }); clearInterval(t.timer); Dock.tabs = Dock.tabs.filter(x => x !== t); if (Dock.on === id) Dock.on = Dock.tabs.at(-1)?.id; dockDraw();
}
function dockDraw() {
  const d = $('#dock'); if (!Dock.tabs.length) { d.innerHTML = ''; d.style.height = ''; d.className = ''; return; }
  document.documentElement.style.setProperty('--dk', Dock.min ? '3.5rem' : Dock.h + 10 + 'px');
  const ic = { logs: 'logs', term: 'term', exec: 'term', edit: 'edit' }; d.style.height = Dock.min ? '2.875rem' : Dock.side ? Dock.h + 'px' : ''; d.className = Dock.min || Dock.side ? 'low' : 'ctr' + (Dock.max ? ' max' : ''); const big = Dock.side ? Dock.h > 600 : Dock.max;
  let bar = $('.dtabs', d); if (!bar) { d.innerHTML = '<div class="grip" aria-hidden="true"></div><div class="dtabs"></div>'; bar = $('.dtabs', d); }
  bar.innerHTML = `<div class="list" role="tablist" aria-label="Open tools">${Dock.tabs.map(t => `<div class="dt ${t.id === Dock.on ? 'on' : ''}"><button role="tab" aria-selected="${t.id === Dock.on}" data-act="dk-on" data-id="${t.id}">${I(ic[t.type])}<span class="trunc">${esc(t.title)}</span></button><button class="x" data-act="dk-x" data-id="${t.id}" aria-label="Close ${esc(t.title)}">${I('x')}</button></div>`).join('')}</div><button class="btn ghost ic sm" data-act="dk-side" aria-label="${Dock.side ? 'Open in the center' : 'Dock to the bottom'}" title="${Dock.side ? 'Open in the center' : 'Dock to the bottom'}">${I(Dock.side ? 'win' : 'dockb')}</button><button class="btn ghost ic sm" data-act="dk-max" aria-label="${big ? 'Restore size' : 'Enlarge'}" title="${big ? 'Restore size' : 'Enlarge'}">${I('max')}</button><button class="btn ghost ic sm" data-act="dk-min" aria-label="${Dock.min ? 'Expand' : 'Minimize'}" title="${Dock.min ? 'Expand' : 'Minimize'}">${I(Dock.min ? 'up' : 'down')}</button>`;
  Dock.tabs.forEach(t => { if (!t.el.isConnected) d.append(t.el); t.el.hidden = t.id !== Dock.on; }); $$('.dp', d).forEach(e => { if (!Dock.tabs.some(t => t.el === e)) e.remove(); });
}

/* ---------- logs ---------- */
function openLogs(c, k, o) {
  const pk = kd(c, 'pods'); let pods = k.kind === 'Pod' ? [o] : podsOf(c, o).filter(p => !p.metadata.deletionTimestamp); if (!canObj('logs', c, k, o)) return guarded('logs', c, k, o, 'View logs', 'GET', null, { cls: 'session' });
  audit({ act: 'Viewed logs', cls: 'session', ...at(c, k, o), req: 'GET ' + (pods[0] ? path(pk, pods[0]) + '/log' : ''), note: 'Live stream opened' }); if (!pods.length) return toast('bad', 'There are no pods to read logs from.');
  dockOpen({ type: 'logs', uniq: 'logs' + c + o.metadata.uid, title: o.metadata.name, init(t) {
    Object.assign(t, { pod: pods.length > 1 ? '' : pods[0].metadata.name, follow: true, q: '', lv: '', prev: false, lines: [] });
    t.load = () => { const l = pods.filter(p => !t.pod || p.metadata.name === t.pod); t.lines = l.flatMap(p => podLogs(p, l.length > 1 ? 50 : 160, t.prev).map(x => [...x, p.metadata.name])).sort((a, b) => a[0] - b[0]); t.draw(); };
    let multi = pods.length > 1; const opts = () => `<option value="">All ${pods.length} pods</option>${pods.map(p => `<option${p.metadata.name === t.pod ? ' selected' : ''}>${esc(p.metadata.name)}</option>`).join('')}`;
    t.el.innerHTML = `<div class="dbar">${multi ? `<select class="in" data-l="pod" aria-label="Pod">${opts()}</select>` : ''}<select class="in" data-l="lv" aria-label="Level"><option value="">Any level</option><option>INFO</option><option value="WARN">WARN and above</option><option value="ERROR">ERROR and above</option></select><span class="search">${I('search')}<input class="in" data-l="q" placeholder="Search logs" aria-label="Search logs"></span><span class="dim3 num" data-l="n"></span><span class="sp"></span><label class="c"><input type="checkbox" data-l="prev">Previous container</label><button class="btn sm" data-l="follow"></button><button class="btn sm" data-l="dl">${I('dl')}Download</button></div><div class="out" tabindex="0" role="log" aria-live="off" aria-label="Log output"></div>`;
    const out = $('.out', t.el), g = n => $(`[data-l=${n}]`, t.el), rank = { DEBUG: 0, INFO: 1, WARN: 2, ERROR: 3, FATAL: 4 };
    const vis = () => t.lines.filter(l => (!t.lv || rank[l[1]] >= rank[t.lv]) && (!t.q || l[2].toLowerCase().includes(t.q.toLowerCase())));
    const hi = s => { if (!t.q) return esc(s); const i = s.toLowerCase().indexOf(t.q.toLowerCase()); return i < 0 ? esc(s) : esc(s.slice(0, i)) + '<mark>' + esc(s.slice(i, i + t.q.length)) + '</mark>' + esc(s.slice(i + t.q.length)); };
    t.draw = () => { const v = vis().slice(-600), st0 = out.scrollTop; g('n').textContent = plural(v.length, 'line'); out.innerHTML = v.length ? v.map(l => `<div><span class="t">${clock(l[0], 1)}</span> <span class="lv-${l[1]}">${l[1].padEnd(5)}</span> ${multi && !t.pod ? `<span class="t">${esc(l[3].slice(-5))}</span> ` : ''}${hi(l[2])}</div>`).join('') : `<span class="t">${t.lines.length ? 'No lines match.' : 'The container has not started, so there are no logs yet.'}</span>`; out.scrollTop = t.follow ? 1e9 : st0; g('follow').innerHTML = I(t.follow ? 'pause' : 'play') + (t.follow ? 'Pause' : 'Follow'); };
    t.el.addEventListener('input', e => { const n = e.target.dataset.l; if (n === 'q') { t.q = e.target.value; t.draw(); } if (n === 'pod') { t.pod = e.target.value; t.load(); } if (n === 'lv') { t.lv = e.target.value; t.draw(); } if (n === 'prev') { t.prev = e.target.checked; t.load(); } });
    g('follow').onclick = () => { t.follow = !t.follow; t.draw(); }; g('dl').onclick = () => { download(o.metadata.name + '.log', vis().map(l => iso(l[0]) + ' ' + l[1] + ' ' + l[2]).join('\n')); audit({ act: 'Downloaded logs', cls: 'session', ...at(c, k, o) }); };
    out.onwheel = e => { if (e.deltaY < 0 && t.follow) { t.follow = false; t.draw(); } };
    t.load(); t.timer = setInterval(() => {
      if (k.kind !== 'Pod') { const np = podsOf(c, o).filter(p => !p.metadata.deletionTimestamp); if (np.length && np.map(p => p.metadata.name).join() !== pods.map(p => p.metadata.name).join()) { pods = np; if (t.pod && !np.some(p => p.metadata.name === t.pod)) t.pod = ''; const s = g('pod'); if (s) s.innerHTML = opts(); } }
      if (!t.follow || t.prev || Dock.on !== t.id || Dock.min) return; const l = pods.filter(p => (!t.pod || p.metadata.name === t.pod) && p.status.containerStatuses[0].ready && !p.metadata.deletionTimestamp); if (!l.length) return; const p = l[Math.floor(Math.random() * l.length)], n = Date.now(); t.lines.push([n, ...logLine(p, n), p.metadata.name]); if (t.lines.length > 1500) t.lines.splice(0, 300); t.draw(); }, 900);
  } });
}

/* ---------- terminals ---------- */
function openTerm(c, pod) {
  const pk = kd(c, 'pods'); if (pod && !canObj('exec', c, pk, pod)) return guarded('exec', c, pk, pod, 'Open shell', 'POST', null, { cls: 'session' });
  audit(pod ? { act: 'Opened shell', cls: 'session', ...at(c, pk, pod), req: 'POST ' + path(pk, pod) + '/exec?command=sh', note: 'Commands in this session are recorded' } : { act: 'Opened kubectl terminal', cls: 'session', c });
  dockOpen({ type: pod ? 'exec' : 'term', at: pod && at(c, pk, pod), title: pod ? pod.metadata.name : 'kubectl on ' + c, init(t) {
    let hist = [], hi = 0, sh = pod || null; const nested = !pod, ns = nsOf(c).includes('checkout') ? 'checkout' : nsOf(c)[0] || 'default', ctx = { ns };
    t.el.innerHTML = `<div class="dbar"><span class="dim">${pod ? `Shell in ${esc(pod.metadata.namespace)}/${esc(pod.metadata.name)}` : 'Namespace'}</span>${pod ? '' : `<select class="in" aria-label="Default namespace">${nsOf(c).map(n => `<option${n === ns ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>`}<span class="sp"></span><span class="dim3">Every command is recorded</span></div><div class="out nw"><div class="hist"></div><div class="tin"><span class="p"></span><input spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="Command"></div></div>`;
    const H = $('.hist', t.el), inp = $('input', t.el), out = $('.out', t.el), P = () => sh ? '/app $' : `${c}:${ctx.ns} $`, setP = () => $('.p', t.el).textContent = P(), pr = (s, k = '') => { if (s === '' || s == null) return; const d = document.createElement('div'); if (k) d.className = k; d.textContent = s; H.append(d); };
    const s0 = $('select', t.el); if (s0) s0.onchange = () => { ctx.ns = s0.value; setP(); inp.focus(); };
    pr(pod ? 'Connected. Type "help" for commands, "exit" to leave.' : `Connected to ${c} as ${S.me.mail}. Type "help" for commands.\nTry: kubectl get pods`, 't'); setP(); setTimeout(() => inp.focus(), 0);
    out.onclick = e => { if (!String(getSelection())) inp.focus(); };
    inp.onkeydown = e => {
      if (e.key === 'ArrowUp') { e.preventDefault(); hi = Math.max(0, hi - 1); inp.value = hist[hi] || ''; } else if (e.key === 'ArrowDown') { e.preventDefault(); hi = Math.min(hist.length, hi + 1); inp.value = hist[hi] || ''; }
      else if (e.key === 'l' && e.ctrlKey) { e.preventDefault(); H.innerHTML = ''; }
      else if (e.key === 'Tab' && inp.value && !sh) { const w = inp.value.split(/\s+/), last = w.at(-1); if (!last) return; e.preventDefault(); const pool = w.length === 1 ? ['kubectl'] : w.length === 2 ? ['get', 'describe', 'logs', 'delete', 'scale', 'rollout', 'cordon', 'uncordon', 'drain', 'top', 'exec', 'api-resources', 'auth', 'config', 'version'] : [...shownKinds(c).map(k => k.plural), ...['pods', 'deployments', 'statefulsets', 'services', 'nodes'].flatMap(k => visible(c, kd(c, k)).filter(o => !o.metadata.namespace || o.metadata.namespace === ctx.ns).map(o => o.metadata.name)), ...(w.at(-2) === '-n' ? nsOf(c) : [])], m = [...new Set(pool.filter(x => x.startsWith(last)))]; if (m.length === 1) inp.value = [...w.slice(0, -1), m[0]].join(' ') + ' '; else if (m.length) { pr(P() + ' ' + inp.value, 'p'); pr(m.slice(0, 40).join('  ')); let i = last.length; while (m.every(x => x[i] && x[i] === m[0][i])) i++; inp.value = [...w.slice(0, -1), m[0].slice(0, i)].join(' '); out.scrollTop = 1e9; } }
      else if (e.key === 'Enter') {
        const v = inp.value.trim(); inp.value = ''; pr(P() + ' ' + v, 'p'); if (v) { hist.push(v); hi = hist.length; }
        if (v === 'clear') H.innerHTML = ''; else if (v === 'history') pr(hist.map((x, i) => `${i + 1}  ${x}`).join('\n'));
        else if (sh) { if (v === 'exit') { if (nested) { sh = null; setP(); } else return dockClose(t.id, true); } else if (v) { audit({ act: 'Ran command in pod', cls: 'session', ...at(c, pk, sh), req: v, client: 'Web terminal' }); if (!res(c, 'pods').includes(sh)) pr('The pod is gone. Close this tab and open a shell on a new pod.', 'e'); else { const r = podSh(c, sh, v); pr(r.t); pr(r.e, 'e'); } } }
        else if (v === 'exit') return dockClose(t.id, true);
        else if (v) { const r = kubectl(c, v, ctx); pr(r.t); pr(r.e, 'e'); if (r.exec) { sh = r.exec; audit({ act: 'Opened shell', cls: 'session', ...at(c, pk, sh), req: v, client: 'Web terminal' }); pr('Connected. Type "exit" to return to kubectl.', 't'); setP(); } }
        out.scrollTop = 1e9; out.scrollLeft = 0;
      }
    };
  } });
}

/* ---------- YAML editor ---------- */
const TPL = {
  Deployment: n => `apiVersion: apps/v1\nkind: Deployment\nmetadata:\n  name: hello-web\n  namespace: ${n}\n  labels:\n    app: hello-web\nspec:\n  replicas: 2\n  selector:\n    matchLabels:\n      app: hello-web\n  template:\n    metadata:\n      labels:\n        app: hello-web\n    spec:\n      containers:\n      - name: web\n        image: docker.io/library/nginx:1.29\n        ports:\n        - containerPort: 80\n        resources:\n          requests:\n            cpu: 50m\n            memory: 64Mi\n          limits:\n            memory: 256Mi\n`,
  Service: n => `apiVersion: v1\nkind: Service\nmetadata:\n  name: hello-web\n  namespace: ${n}\nspec:\n  type: ClusterIP\n  selector:\n    app: hello-web\n  ports:\n  - name: http\n    port: 80\n    targetPort: 80\n    protocol: TCP\n`,
  ConfigMap: n => `apiVersion: v1\nkind: ConfigMap\nmetadata:\n  name: hello-config\n  namespace: ${n}\ndata:\n  LOG_LEVEL: info\n  FEATURE_BANNER: "true"\n`,
  Secret: n => `apiVersion: v1\nkind: Secret\nmetadata:\n  name: hello-secret\n  namespace: ${n}\ntype: Opaque\ndata:\n  TOKEN: c2FtcGxl\n`,
  CronJob: n => `apiVersion: batch/v1\nkind: CronJob\nmetadata:\n  name: nightly-report\n  namespace: ${n}\nspec:\n  schedule: "0 2 * * *"\n  suspend: false\n  jobTemplate:\n    spec:\n      template:\n        spec:\n          restartPolicy: Never\n          containers:\n          - name: report\n            image: registry.example.com/batch/report:1.0.0\n`,
  Namespace: () => `apiVersion: v1\nkind: Namespace\nmetadata:\n  name: new-team\n  labels:\n    team: new-team\nspec: {}\n`,
  CustomResourceDefinition: () => `apiVersion: apiextensions.k8s.io/v1\nkind: CustomResourceDefinition\nmetadata:\n  name: storefeatures.retail.example.com\nspec:\n  group: retail.example.com\n  scope: Namespaced\n  names:\n    kind: StoreFeature\n    plural: storefeatures\n    singular: storefeature\n    shortNames:\n    - sf\n  versions:\n  - name: v1alpha1\n    served: true\n    storage: true\n    schema:\n      openAPIV3Schema:\n        type: object\n        x-kubernetes-preserve-unknown-fields: true\n`
};
function template(c, k, ns) {
  if (TPL[k.kind]) return TPL[k.kind](ns); const ex = [c, ...CLUSTERS.map(x => x.id)].map(x => res(x, k.key)[0]).find(Boolean); if (ex) { const o = strip(ex); const m = { name: 'new-' + k.kind.toLowerCase(), ...(k.ns ? { namespace: ns } : {}) }; return toYaml({ ...o, metadata: m }); }
  return `apiVersion: ${k.gv}\nkind: ${k.kind}\nmetadata:\n  name: example\n${k.ns ? `  namespace: ${ns}\n` : ''}spec:\n  enabled: true\n`;
}
function openEditor(c, k, o) {
  const ns = U.ns?.[c] || nsOf(c).find(n => !SYSNS[n] && n !== 'default') || 'default';
  if (o && !canObj('edit', c, k, o)) return guarded('edit', c, k, o, 'Edit ' + k.kind.toLowerCase(), 'PUT', null);
  const orig = o ? toYaml(strip(o)) : ''; if (o) audit({ act: 'Opened manifest for editing', cls: 'read', ...at(c, k, o), req: 'GET ' + path(k, o) });
  dockOpen({ type: 'edit', uniq: o && 'edit' + c + o.metadata.uid, title: o ? o.metadata.name : 'New resource', init(t) {
    const kinds = shownKinds(c).filter(x => x.verbs.length > 3 && !['Pod', 'ReplicaSet', 'Node', 'ReplicationController'].includes(x.kind));
    t.el.innerHTML = `<div class="dbar">${o ? `<b>${esc(k.kind)}/${esc(o.metadata.name)}</b><span class="dim3">${esc([c, o.metadata.namespace].filter(Boolean).join(' › '))}</span>` : `<label class="c" style="align-items:center">Template <select class="in" data-e="tpl">${kinds.map(x => `<option value="${esc(x.key)}"${x === k ? ' selected' : ''}>${esc(x.kind)}</option>`).join('')}</select></label><span class="dim3">${esc(c)}</span>`}<span class="sp"></span><span data-e="st" role="status"></span>${o ? '<button class="btn sm" data-e="reset">Reset</button>' : ''}<button class="btn pri sm" data-e="go">${o ? 'Review changes' : 'Review and create'}</button></div><div class="ed"><div class="ln" aria-hidden="true"></div><div class="wrap"><pre aria-hidden="true"></pre><textarea spellcheck="false" autocapitalize="off" autocomplete="off" wrap="off" aria-label="Manifest"></textarea></div></div>`;
    const ta = $('textarea', t.el), pre = $('pre', t.el), ln = $('.ln', t.el), sEl = $('[data-e=st]', t.el), goB = $('[data-e=go]', t.el); let V;
    const draw = () => { const v = ta.value; pre.innerHTML = hlYaml(v) + '\n '; V = validate(c, v, o); ln.innerHTML = v.split('\n').map((_, i) => V.err && V.line === i + 1 ? `<b>${i + 1}</b>` : i + 1).join('\n'); sEl.innerHTML = V.err ? st('bad', `Line ${V.line}: ${V.err}`) : v === orig ? '<span class="dim3">No changes</span>' : st('ok', 'Valid manifest'); goB.disabled = !!V.err || v === orig; };
    let base; const set = v => { base = v; ta.value = v; draw(); }; t.dirty = () => ta.value !== base; ta.oninput = draw; set(o ? orig : template(c, k, ns));
    ta.onkeydown = e => { if (e.key === 'Tab' && !e.shiftKey) { e.preventDefault(); ta.setRangeText('  ', ta.selectionStart, ta.selectionEnd, 'end'); draw(); } if (e.key === 'Enter') { const b = ta.value.slice(0, ta.selectionStart).split('\n').at(-1), ind = b.match(/^ */)[0] + (/:\s*$/.test(b) ? '  ' : ''); e.preventDefault(); ta.setRangeText('\n' + ind, ta.selectionStart, ta.selectionEnd, 'end'); draw(); } if (e.key === 's' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); if (!goB.disabled) goB.click(); } };
    const tp = $('[data-e=tpl]', t.el); if (tp) tp.onchange = () => { const f = () => set(template(c, kd(c, tp.value), ns)); t.dirty() ? confirmBox({ title: 'Replace your manifest?', body: '<p>The template will overwrite what you typed.</p>', cta: 'Replace', danger: 1, yes: f }) : f(); };
    const rs = $('[data-e=reset]', t.el); if (rs) rs.onclick = () => set(orig);
    goB.onclick = () => { draw(); if (V.err) return; const n = V.obj, prod = cl(c).env === 'prod', roll = o && WL.includes(k.key) && JSON.stringify(n.spec.template) !== JSON.stringify(o.spec.template);
      confirmBox({ title: o ? `Apply changes to ${n.metadata.name}?` : `Create ${n.kind} ${n.metadata.name}?`, cta: o ? 'Apply' : 'Create', body: `${prod ? `<div class="note warn">${I('warn')}<div>This is a production cluster: <b>${c}</b></div></div>` : ''}${roll ? '<p>The pod template changed, so this starts a rolling update.</p>' : ''}<p>${st('ok', 'Server dry run passed')}</p>${diffHtml(orig, ta.value)}`, yes: () => { const ok = Ops.apply(c, n, o); if (ok) { dockClose(t.id, true); const nk = kdKind(c, n.kind, n.apiVersion); U.dtab = 'overview'; go(objHash(c, nk, n)); if (n.kind === 'CustomResourceDefinition') toast('ok', `${n.spec.names.kind} is now available under Custom resources`); } } }); $('.modal')?.classList.add('w'); };
  } });
}
