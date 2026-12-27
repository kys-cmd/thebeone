import {StrictMode} from 'react';
import {createRoot} from 'react-dom/client';
import { ThemeProvider } from 'next-themes';
import App from './App.tsx';
import './index.css';
import { logger } from './lib/diagnostics';
import { AppErrorBoundary } from './components/AppErrorBoundary';

// Global error tracking initialization
try {
  logger.init();
} catch (err) {
  console.warn('Logger initialization skipped:', err);
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <AppErrorBoundary>
      <ThemeProvider attribute="class" defaultTheme="light" enableSystem>
        <App />
      </ThemeProvider>
    </AppErrorBoundary>
  </StrictMode>,
);
