import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { Ring } from '../components/charts.jsx';
import { Icon, Logo } from '../components/Icon.jsx';
import { Avatar, Kpi, Note, Skeleton, Status, Tile } from '../components/ui.jsx';

const MESSAGES = {
  '/signin-failed': 'The provider did not confirm this sign-in. Try again, or ask an administrator.',
  '/signin-refused': 'Your GitHub account is not in an organization that may use this console. If it should be, ask an administrator, and make sure you accepted the invitation to the organization.',
};

export function Login({ onSignedIn }) {
  const options = useQuery({ queryKey: ['sign-in-options'], queryFn: () => api.get('/auth/options'), staleTime: Infinity });
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const [mail, setMail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  useEffect(() => {
    document.title = 'Sign in · KRO Console';
  }, []);
  const o = options.data;

  const enter = async (address, secret) => {
    setBusy(address);
    setError('');
    try {
      await api.post('/auth/login', { mail: address, password: secret });
      if (['/', ...Object.keys(MESSAGES)].includes(pathname)) navigate('/overview', { replace: true });
      onSignedIn();
    } catch (e) {
      setError(e.message);
      setBusy('');
    }
  };
  return (
    <div id="login-root">
      <div className="login">
        <div className="lform">
          <div className="brand"><Logo /><span>KRO Console</span></div>
          <div className="in-c">
            <h1>Sign in</h1>
            <p className="dim" style={{ margin: '.375rem 0 1.375rem' }}>Use the account your administrator linked to your access.</p>
            {MESSAGES[pathname] && !error && <div role="alert" style={{ marginBottom: '1rem' }}><Note tone="bad">{MESSAGES[pathname]}</Note></div>}
            {options.isPending && <><Skeleton height="2.875rem" /><br /><Skeleton height="2.875rem" /></>}
            {options.error && <Note tone="bad">{options.error.message}</Note>}
            {o?.github && <a className="btn pri" href="/oauth2/authorization/github">Continue with GitHub</a>}
            {o?.entra && <a className={`btn ${o.github ? '' : 'pri'}`} href="/oauth2/authorization/entra">Continue with Azure DevOps</a>}
            {(o?.github || o?.entra) && <div className="or">or use a password</div>}
            {o && (
              <form onSubmit={e => { e.preventDefault(); enter(mail.trim(), password); }}>
                <label className="f">Email<input className="in" type="email" name="email" value={mail} onChange={e => setMail(e.target.value)} autoComplete="username" required /></label>
                <label className="f">Password<input className="in" type="password" name="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required /></label>
                {error && <p className="st bad" role="alert" style={{ marginBottom: '.625rem', whiteSpace: 'normal' }}><Icon name="bad" />{error}</p>}
                <button type="submit" className={`btn ${o.github || o.entra || o.samplePassword ? '' : 'pri'}`} disabled={!!busy}>Sign in with password</button>
              </form>
            )}
            {o?.samplePassword && (
              <>
                <div className="or">or explore the sample data</div>
                <div className="who">
                  {o.samplePeople.map(p => (
                    <button type="button" key={p.mail} onClick={() => enter(p.mail, o.samplePassword)} disabled={!!busy}>
                      <Avatar person={{ id: p.name, name: p.name }} /><span className="sp"><b className="trunc">{p.name}</b><small className="trunc">{p.title}</small></span>{busy === p.mail && <Icon name="spin" className="spin" />}
                    </button>
                  ))}
                </div>
                <p className="hint" style={{ marginTop: '.875rem' }}>Each person has different permissions, so the console shows them different things.</p>
              </>
            )}
          </div>
        </div>
        <div className="lart" aria-hidden="true">
          <div><h2>Every cluster, one console</h2><p>Onboard by subscription, work on any resource, and see who changed what.</p></div>
          <div className="floats">
            <div className="fl1"><Ring value={66} label="CPU" /><Ring value={48} label="Memory" /><div><b>aks-retail-prod-sin</b><span>Production, South India</span><Status tone="ok">Healthy</Status></div></div>
            <div className="fl1 b"><Tile icon="ok" tint="grn" /><div><b>cart rolled out</b><span>6 of 6 replicas ready</span></div></div>
            <div className="fl1 c"><Tile icon="key" tint="vio" /><div><b>Access granted for 4 hours</b><span>On-call responder, checkout</span></div></div>
          </div>
          <div className="peek">
            <div className="pk"><Kpi label="Clusters" value="7" detail="3 regions" icon="cluster" /><Kpi label="Pods running" value="519" detail="None pending" icon="work" tint="vio" /><Kpi label="Error rate" value={<>0.51<small>%</small></>} detail={<span className="good">On target</span>} icon="pulse" tint="grn" /></div>
            <div className="card"><b>Requests per second</b><div className="bars">{[46, 62, 55, 78, 96, 70, 84, 66, 74, 58].map((h, i) => <i key={i} className={i === 4 ? 'hi' : ''} style={{ height: `${h}%` }} />)}</div></div>
          </div>
        </div>
      </div>
    </div>
  );
}
