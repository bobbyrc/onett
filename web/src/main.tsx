// Tokens, base, shell and shared components come first, so a page's own CSS file can override them.
import './styles.css';
import './chat-tokens.css';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { App } from './App';
import { loadAuthState } from './auth';
import { watchSystemTheme } from './lib/theme';
import { retryPolicy } from './queries';

// public/theme.js chose the theme before the first paint; this follows the system if it changes.
watchSystemTheme();

// Asks the server who is signed in; App waits on the answer before drawing the rest of the UI.
void loadAuthState();

const queryClient = new QueryClient({
  defaultOptions: {
    queries: { retry: retryPolicy },
  },
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <App />
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
);
