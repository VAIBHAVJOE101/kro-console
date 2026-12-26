import { Icon } from '../components/Icon.jsx';
import { ModalHead, openModal } from '../components/overlay.jsx';
import { prefs, setPref } from '../lib/store.js';

const ACCENTS = [['indigo', 'Indigo', '#4f5bf5'], ['blue', 'Blue', '#2563eb'], ['violet', 'Violet', '#7c3aed'], ['teal', 'Teal', '#0f766e'], ['rose', 'Rose', '#be185d']];
export const openAppearance = () => openModal(<Appearance />, { size: 'm', label: 'Appearance' });

function Look({ name, value, current, title, children }) {
  return <button type="button" className={`pick look ${value === current ? 'on' : ''}`} aria-pressed={value === current} onClick={() => setPref(name, value)}>{children}<b>{title}</b></button>;
}
const Screen = ({ kind }) => <span className={`scr ${kind}`} aria-hidden="true"><i /><i /><i /></span>;
const Lines = ({ n, compact }) => <span className={`den ${compact ? 'c' : ''}`} aria-hidden="true">{Array.from({ length: n }, (_, i) => <i key={i} />)}</span>;

function Appearance() {
  const { theme, accent, density } = prefs.use();
  return (
    <>
      <ModalHead title="Appearance" sub="Saved in this browser" />
      <div className="mb">
        <h3>Theme</h3>
        <div className="looks"><Look name="theme" value="light" current={theme} title="Light"><Screen kind="l" /></Look><Look name="theme" value="dark" current={theme} title="Dark"><Screen kind="d" /></Look></div>
        <h3>Accent color</h3>
        <div className="sws">{ACCENTS.map(([v, label, color]) => <button type="button" key={v} className={v === accent ? 'on' : ''} aria-pressed={v === accent} onClick={() => setPref('accent', v)}><i style={{ background: color }}>{v === accent && <Icon name="check" />}</i>{label}</button>)}</div>
        <h3>Table rows</h3>
        <div className="looks"><Look name="density" value="cozy" current={density} title="Comfortable"><Lines n={3} /></Look><Look name="density" value="compact" current={density} title="Compact"><Lines n={5} compact /></Look></div>
      </div>
    </>
  );
}
