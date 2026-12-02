import { IconContext } from '@phosphor-icons/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initKoraTheme } from '@/components/layout/kora-settings-button';
import { KoraToaster } from '@/components/ui/toaster';
import { App } from './App';
import { StudioProvider } from './store/studio-context';
import './styles/globals.css';

initKoraTheme();

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Root element #root not found');
}

createRoot(rootEl).render(
  <StrictMode>
    <IconContext.Provider value={{ weight: 'bold' }}>
      <KoraToaster>
        <StudioProvider>
          <App />
        </StudioProvider>
      </KoraToaster>
    </IconContext.Provider>
  </StrictMode>,
);
