import { useNavigate } from 'react-router';
import { useAccess, useFleet } from '../api/hooks.js';
import { Meter } from '../components/charts.jsx';
import { Icon } from '../components/Icon.jsx';
import { closeModal, ModalHead, openModal } from '../components/overlay.jsx';
import { Button, Tile } from '../components/ui.jsx';
import { ENVIRONMENTS, plural } from '../lib/format.js';
import { notAllowed } from '../lib/access.js';
import { estate } from './navigation.js';

export const openClusterPicker = () => openModal(<ClusterPicker />, { size: 'w', label: 'Open a cluster' });

function ClusterPicker() {
  const navigate = useNavigate();
  const access = useAccess();
  const fleet = useFleet().data;
  if (!fleet) return null;
  const go = to => {
    closeModal();
    navigate(to);
  };
  return (
    <>
      <ModalHead title="Open a cluster" sub={`${plural(fleet.clusters.length, 'cluster')} you can access, by tenant and subscription`} />
      <div className="mb">
        {estate(fleet).map(({ tenant, subscriptions }) => (
          <div key={tenant.id}>
            <div className="row cbt"><Tile icon="org" tint="vio" className="sm" /><b>{tenant.name}</b><span className="dim3">{tenant.domain}</span></div>
            {subscriptions.map(s => (
              <div key={s.id}>
                <div className="cbs"><Icon name="wallet" />{s.name}</div>
                <div className="cbg">
                  {s.clusters.map(c => (
                    <button type="button" className="pick" key={c.id} onClick={() => go(`/c/${c.id}`)}>
                      <i className={`dot ${c.health}`} style={{ marginTop: '.4375rem' }} /><div className="sp"><b className="trunc">{c.id}</b><span className="trunc blk">{ENVIRONMENTS[c.environment]}{c.region && `, ${c.region}`}</span></div>
                      {c.now?.cpu != null && <div className="mini"><Meter value={c.now.cpu} /><small>CPU</small></div>}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
      <div className="mf"><Button icon="plus" onClick={() => go('/onboard')} deny={!access.platform('onboard') && notAllowed('onboard')}>Onboard clusters</Button></div>
    </>
  );
}
