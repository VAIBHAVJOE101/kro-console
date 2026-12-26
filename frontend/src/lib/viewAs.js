import { useNavigate } from 'react-router';
import { api } from '../api/client.js';
import { useRefresh } from '../api/hooks.js';
import { toast } from '../components/overlay.jsx';
import { closeAllTools } from '../tools/tools.js';

/** Lets a platform admin see the console exactly as someone else does. */
export function useViewAs() {
  const navigate = useNavigate();
  const refresh = useRefresh();
  return person =>
    api.post('/session/view-as', { person: person.id }).then(() => {
      closeAllTools();
      navigate('/overview');
      refresh();
      toast('ok', `You now see what ${person.name} sees`, true);
    }, e => toast('bad', e.message));
}
