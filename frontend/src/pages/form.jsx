import { useState } from 'react';
import { api } from '../api/client.js';
import { useRefresh } from '../api/hooks.js';
import { toast } from '../components/overlay.jsx';
import { Note } from '../components/ui.jsx';

export const Toggle = ({ on, onChange, label, detail }) => <button type="button" role="switch" aria-checked={on} className="tog" onClick={() => onChange(!on)}><span><b>{label}</b>{detail && <small>{detail}</small>}</span><i className="sw" /></button>;
export const Secret = ({ stored, ...props }) => <input className="in mono" type="password" autoComplete="new-password" spellCheck="false" placeholder={stored ? 'Stored. Type to replace it.' : ''} {...props} />;
export const list = text => [...new Set(text.split(/[\s,;]+/).filter(Boolean))];

/** Local copy of one section. The parent gives it a key made of the saved values, so saving starts it afresh. */
export function useSection(section, start, toBody = v => v) {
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
      await api.post(`/settings/${section}`, toBody(value));
      setState({});
      toast('ok', 'Settings saved', true);
      refresh();
    } catch (x) {
      setState({ error: x.message });
    }
  };
  return { value, set, save, dirty: JSON.stringify(value) !== first, ...state };
}

export const Foot = ({ form, children }) => (
  <>
    {form.error && <div role="alert" style={{ marginBottom: '.875rem' }}><Note tone="bad">{form.error}</Note></div>}
    <div className="row"><button type="submit" className="btn pri" disabled={!form.dirty || form.busy}>{form.busy ? 'Saving' : 'Save'}</button>{children}</div>
  </>
);
