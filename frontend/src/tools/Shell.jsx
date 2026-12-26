import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import '@xterm/xterm/css/xterm.css';
import { useEffect, useRef, useState } from 'react';
import { useSession } from '../api/hooks.js';
import { Button, Select } from '../components/ui.jsx';
import { containersOf } from '../lib/kinds.js';
import { openShell } from '../lib/shell.js';
import { prefs } from '../lib/store.js';

function colours() {
  const css = getComputedStyle(document.documentElement);
  const v = name => css.getPropertyValue(name).trim();
  return { background: v('--code'), foreground: v('--ink'), cursor: v('--acc'), cursorAccent: v('--code'), selectionBackground: '#7a86ff66', green: v('--ok-t'), red: v('--bad-t'), yellow: v('--warn-t'), blue: v('--acc-text'), brightBlack: v('--ink3') };
}

/** A real terminal in a container. */
export default function Shell({ tab, visible }) {
  const { cluster, object } = tab;
  const containers = containersOf(object).map(c => c.name);
  const [container, setContainer] = useState(containers[0]);
  const [attempt, setAttempt] = useState(0);
  const [ended, setEnded] = useState('');
  const live = useSession().data?.connection?.live;
  const theme = prefs.use(p => p.theme);
  const box = useRef(null);
  const term = useRef(null);
  const fit = useRef(null);

  useEffect(() => {
    const css = getComputedStyle(document.documentElement);
    const t = new Terminal({ cursorBlink: true, fontFamily: css.getPropertyValue('--mono'), fontSize: Math.max(12, parseFloat(css.fontSize) * 0.82), theme: colours(), scrollback: 5000 });
    const f = new FitAddon();
    t.loadAddon(f);
    t.open(box.current);
    term.current = t;
    fit.current = f;
    setEnded('');
    const size = () => {
      if (!box.current?.clientHeight) return;
      f.fit();
      shell.size(t.cols, t.rows);
    };
    const shell = openShell(live, { cluster, ns: object.metadata.namespace, pod: object.metadata.name, container }, {
      opened: size,
      output: bytes => t.write(bytes),
      ended: why => {
        t.write(`\r\n\x1b[90m${why}\x1b[0m\r\n`);
        setEnded(why);
      },
    });
    t.onData(d => shell.type(d));
    const watch = new ResizeObserver(size);
    watch.observe(box.current);
    t.focus();
    return () => {
      watch.disconnect();
      shell.close();
      t.dispose();
    };
  }, [cluster, object.metadata.namespace, object.metadata.name, container, attempt, live]);
  useEffect(() => {
    if (term.current) term.current.options.theme = colours();
  }, [theme]);
  useEffect(() => {
    if (visible) term.current?.focus();
  }, [visible]);
  return (
    <>
      <div className="dbar">
        <span className="dim">Shell in {object.metadata.namespace}/{object.metadata.name}</span>
        {containers.length > 1 && <Select value={container} onChange={setContainer} label="Container" options={containers} />}
        <span className="sp" />
        {ended ? <Button className="sm" icon="restart" onClick={() => setAttempt(attempt + 1)}>Reconnect</Button> : <span className="dim3">Opening and closing a shell is recorded</span>}
      </div>
      <div className="xbox" ref={box} />
    </>
  );
}
