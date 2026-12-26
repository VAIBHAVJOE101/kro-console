import { useState } from 'react';
import { api } from '../api/client.js';
import { useRefresh } from '../api/hooks.js';
import { closeModal, ModalHead, openModal, toast } from '../components/overlay.jsx';
import { Button, Note, Status } from '../components/ui.jsx';
import { plural } from '../lib/format.js';

/** Parts shared by connecting a cluster and replacing its token. */
export const day = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' });

const STEPS = [
  ['Create a service account for the console', 'kubectl apply -f deploy/cluster-access/full.yaml'],
  ['Show its token', 'kubectl -n kro-system describe secret kro-console-token'],
  ['Show the API server address', 'kubectl config view --minify -o "jsonpath={.clusters[0].cluster.server}"'],
  ['Show the CA certificate', 'kubectl config view --minify --raw -o "jsonpath={.clusters[0].cluster.certificate-authority-data}"'],
];
export const TokenHelp = ({ only }) => (
  <details className="help">
    <summary>Where do I get these?</summary>
    <ol>{STEPS.slice(0, only).map(([text, command]) => <li key={command}>{text}<code>{command}</code></li>)}</ol>
    <p className="dim">Use <span className="mono">read-only.yaml</span> instead of <span className="mono">full.yaml</span> if the console should only look at the cluster.</p>
  </details>
);

export function ProbeResult({ probe: p }) {
  const missing = p.permissions.filter(x => !x.allowed);
  return (
    <div className="stack">
      <Note icon="ok">
        <b>Connected.</b> Kubernetes {p.version}, {plural(p.nodes, 'node')}, {p.kinds} kinds of which {p.customKinds} custom. {p.metrics ? 'CPU and memory are available.' : 'metrics-server does not answer, so CPU and memory need Prometheus.'}
        {p.account && <div>Signed in as <span className="mono">{p.account}</span>. {p.expiresAt ? `The token ends on ${day(p.expiresAt)}. An alert reminds you from two weeks before.` : 'The token has no end date.'}</div>}
      </Note>
      <div className="perms" aria-label="What this account may do">{p.permissions.map(x => <Status key={x.name} tone={x.allowed ? 'ok' : 'warn'}>{x.name}</Status>)}</div>
      {missing.length > 0 && <Note tone="warn">This account lacks {plural(missing.length, 'permission')}. The console works, but those actions will be refused by the cluster.</Note>}
    </div>
  );
}

const Secret = props => <input className="in mono" type="password" autoComplete="off" spellCheck="false" {...props} />;
export const TokenField = ({ value, onChange }) => <label className="f wide">Service account token<Secret value={value} onChange={e => onChange(e.target.value)} placeholder="eyJhbGciOi…" /><small>Encrypted before it is stored, and never shown again.</small></label>;
export const CertificateField = ({ value, onChange, optional }) => (
  <label className="f wide">CA certificate, optional<textarea className="in mono" rows="3" value={value} onChange={e => onChange(e.target.value)} placeholder="-----BEGIN CERTIFICATE-----" spellCheck="false" /><small>{optional || 'PEM text or base64. Most clusters, AKS included, need it because they sign their own certificate.'}</small></label>
);

function ReplaceToken({ cluster: c }) {
  const refresh = useRefresh();
  const [token, setToken] = useState('');
  const [certificate, setCertificate] = useState('');
  const [state, setState] = useState({});
  const save = async e => {
    e.preventDefault();
    if (!token.trim() || state.busy) return;
    setState({ busy: true });
    try {
      setState({ probe: await api.post(`/clusters/${c.id}/credentials`, { token, certificate }) });
      setToken('');
      toast('ok', `Token of ${c.id} replaced`, true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return (
    <form onSubmit={save} style={{ display: 'contents' }}>
      <ModalHead title="Replace token" sub={c.apiServer} />
      <div className="mb">
        {state.probe ? <ProbeResult probe={state.probe} /> : (
          <>
            <p className="dim" style={{ marginBottom: '1rem' }}>{c.tokenExpiresAt ? `The current token ends on ${day(c.tokenExpiresAt)}.` : 'The current token has no end date.'} The new one is tested first, so the cluster stays connected if it does not work.</p>
            <TokenField value={token} onChange={setToken} />
            <CertificateField value={certificate} onChange={setCertificate} optional="Leave empty to keep the current one." />
            <TokenHelp only={2} />
            {state.error && <div role="alert"><Note tone="bad">{state.error}</Note></div>}
          </>
        )}
      </div>
      <div className="mf">{state.probe ? <Button type="button" className="pri" onClick={closeModal}>Done</Button> : <><Button type="button" onClick={closeModal}>Cancel</Button><Button type="submit" className="pri" disabled={state.busy || !token.trim()}>{state.busy ? 'Testing' : 'Test and replace'}</Button></>}</div>
    </form>
  );
}
export const replaceToken = cluster => openModal(<ReplaceToken cluster={cluster} />, { label: 'Replace token' });
