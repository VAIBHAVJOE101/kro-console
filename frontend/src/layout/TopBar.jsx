import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useAccess, useAlerts, useFleet, useSession } from '../api/hooks.js';
import { Icon } from '../components/Icon.jsx';
import { openMenu, openPanel, toast } from '../components/overlay.jsx';
import { Avatar } from '../components/ui.jsx';
import { plural } from '../lib/format.js';
import { toggleSide, toggleTheme, view } from '../lib/store.js';
import { useViewAs } from '../lib/viewAs.js';
import { closeAllTools } from '../tools/tools.js';
import { openAppearance } from './Appearance.jsx';
import { openClusterPicker } from './ClusterPicker.jsx';
import { Notifications } from './Notifications.jsx';
import { openPalette } from './Palette.jsx';

export function TopBar({ at }) {
  const navigate = useNavigate();
  const { tabs, last, fleet: home } = view.use();
  const clusters = useFleet().data?.clusters;
  const strip = useRef(null);
  const firing = (useAlerts().data || []).filter(a => a.alert.state === 'firing' && a.alert.severity !== 'info').length;
  const current = at.page === 'cluster' ? at.cluster : '';
  useEffect(() => {
    strip.current?.querySelector('.tab.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [current, tabs.length]);
  const open = tabs.map(id => clusters?.find(c => c.id === id)).filter(Boolean);
  const close = id => {
    const i = tabs.indexOf(id);
    const rest = tabs.filter(t => t !== id);
    if (current === id) {
      const next = rest[i] || rest[i - 1];
      navigate(next ? last[next] || `/c/${next}` : home);
    }
    // After the address has moved on, or the tab would open again.
    setTimeout(() => view.set({ tabs: rest }), 0);
  };
  return (
    <header id="strip">
      <button type="button" className="sbtn menubtn" onClick={toggleSide} aria-label="Show or hide the sidebar" title="Show or hide the sidebar (Ctrl B)"><Icon name="side" /></button>
      <nav className="tabs" aria-label="Open clusters" ref={strip}>
        <div className={`tab pin ${current ? '' : 'on'}`}><button type="button" onClick={() => navigate(home)} aria-current={current ? undefined : 'page'}><Icon name="home" />Fleet</button></div>
        {open.map(c => (
          <div className={`tab ${c.id === current ? 'on' : ''}`} key={c.id}>
            <button type="button" onClick={() => navigate(last[c.id] || `/c/${c.id}`)} title={`${c.id}, ${c.healthText}`} aria-current={c.id === current ? 'page' : undefined}><i className={`dot ${c.health}`} /><span className="trunc">{c.id}</span></button>
            <button type="button" className="x" onClick={() => close(c.id)} aria-label={`Close ${c.id}`}><Icon name="x" /></button>
          </div>
        ))}
        <div className="tab pin add"><button type="button" onClick={openClusterPicker} aria-label="Open another cluster" title="Open another cluster"><Icon name="plus" /></button></div>
      </nav>
      <div className="strip-r">
        <button type="button" className="sbtn find" onClick={openPalette} aria-label="Search everything"><Icon name="search" /><span>Search anything</span><kbd>Ctrl K</kbd></button>
        <button type="button" className="sbtn" onClick={e => openPanel(e.currentTarget, <Notifications />, 'Notifications')} aria-haspopup="dialog" aria-label={`Notifications, ${plural(firing, 'alert')} firing`} title="Notifications"><Icon name="bell" />{firing > 0 && <span className="ct">{firing}</span>}</button>
        <Account />
      </div>
    </header>
  );
}

function Account() {
  const navigate = useNavigate();
  const access = useAccess();
  const session = useSession().data;
  const viewAs = useViewAs();
  if (!session) return null;
  const { person, real, people, mayViewAs } = session;
  const signOut = () => {
    closeAllTools();
    // A full reload clears everything this person has read from memory.
    api.post('/logout').then(() => location.replace(location.pathname), e => toast('bad', e.message));
  };
  const show = e =>
    openMenu(e.currentTarget, [
      `${person.name}, ${person.mail}`, `Signed in with ${real.via}`, '-',
      { icon: 'key', label: 'Your access', run: () => navigate(access.platform('iam') ? '/access/people' : '/access') },
      { icon: 'list', label: 'Your activity', run: () => { view.set({ audit: { user: person.id } }); navigate('/audit'); } },
      { icon: 'drop', label: 'Appearance', run: openAppearance },
      { icon: 'sun', label: 'Light or dark', run: toggleTheme },
      ...(mayViewAs && people?.length ? ['-', 'View the console as', ...people.filter(p => !p.service && p.id !== person.id && p.id !== real.id).map(p => ({ icon: 'user', label: p.name, small: p.title, run: () => viewAs(p) }))] : []),
      '-', { icon: 'out', label: 'Sign out', run: signOut },
    ]);
  return <button type="button" className="sbtn me" onClick={show} aria-haspopup="menu" aria-label={`Account: ${person.name}`}><Avatar person={person} /><Icon name="down" /></button>;
}
