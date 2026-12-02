import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { DesktopShellRoot } from './components/desktop/DesktopShellRoot';
import { DynamicIslandOverlay } from './components/island/DynamicIslandOverlay';
import './index.css';

const params = new URLSearchParams(window.location.search);
const windowMode = params.get('window');

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {windowMode === 'dynamic-island' ? (
      <DynamicIslandOverlay />
    ) : windowMode === 'desktop-shell' ? (
      <DesktopShellRoot />
    ) : (
      <App />
    )}
  </StrictMode>
);
