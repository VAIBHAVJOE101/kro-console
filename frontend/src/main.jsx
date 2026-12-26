import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { HashRouter } from 'react-router';
import '@fontsource-variable/inter';
import '@fontsource-variable/jetbrains-mono';
import './styles/app.css';
import { App } from './App.jsx';
import { applyPrefs } from './lib/store.js';

applyPrefs();
const client = new QueryClient({
  defaultOptions: { queries: { staleTime: 2000, retry: (count, e) => count < 2 && !(e.status >= 400 && e.status < 500) } },
});

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <QueryClientProvider client={client}>
      <HashRouter><App /></HashRouter>
    </QueryClientProvider>
  </StrictMode>,
);
