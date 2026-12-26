import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { whenSignedOut } from './api/client.js';
import { useSession } from './api/hooks.js';
import { Overlays } from './components/overlay.jsx';
import { Failed } from './components/ui.jsx';
import { Shell } from './layout/Shell.jsx';
import { Login } from './pages/Login.jsx';
import { closeAllTools } from './tools/tools.js';

export function App() {
  const client = useQueryClient();
  const session = useSession();
  useEffect(() => {
    whenSignedOut(() => {
      // Nothing read by one person may be on screen for the next.
      closeAllTools();
      client.removeQueries({ predicate: q => q.queryKey[0] !== 'session' });
      client.setQueryData(['session'], null);
    });
  }, [client]);
  const signedOut = session.data === null || session.error?.status === 401;
  let page = null;
  if (session.data) page = <Shell key={session.data.person.id} />;
  else if (signedOut) page = <Login onSignedIn={() => client.resetQueries()} />;
  else if (session.error) page = <div id="login-root"><Failed error={session.error} retry={session.refetch} /></div>;
  return <>{page}<Overlays /></>;
}

