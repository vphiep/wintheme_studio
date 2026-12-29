import { StrictMode, Suspense, lazy } from 'react';
import { createRoot } from 'react-dom/client';
// Bundled locally (font-src 'self'); unicode-range subsets mean only Latin/Vietnamese glyph
// files that are actually used get loaded.
import '@fontsource/be-vietnam-pro/400.css';
import '@fontsource/be-vietnam-pro/500.css';
import '@fontsource/be-vietnam-pro/600.css';
import '@fontsource/be-vietnam-pro/700.css';
import './index.css';
import { startMemoryJanitor } from './services/memoryJanitor';
import { installMotionGrid } from './animations/framePacing';

const params = new URLSearchParams(window.location.search);
const windowMode = params.get('window');

// Each webview only downloads/parses the code for its own root. The overlay windows no longer
// carry every Studio page in their JS heap, which keeps per-window renderer memory low.
const Root =
  windowMode === 'dynamic-island'
    ? lazy(() =>
        import('./components/island/DynamicIslandOverlay').then((m) => ({
          default: m.DynamicIslandOverlay,
        }))
      )
    : windowMode === 'media-fullscreen'
    ? lazy(() =>
        import('./components/media-fullscreen/MediaFullscreenRoot').then((m) => ({
          default: m.MediaFullscreenRoot,
        }))
      )
    : windowMode === 'screen-light'
    ? lazy(() =>
        import('./components/screen-light/ScreenLightRoot').then((m) => ({
          default: m.ScreenLightRoot,
        }))
      )
    : lazy(() => import('./App').then((m) => ({ default: m.App })));

// Every window (Studio, island, fullscreen player, screen light): idle garbage sweeps.
startMemoryJanitor();

installMotionGrid();
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Suspense fallback={null}>
      <Root />
    </Suspense>
  </StrictMode>
);
