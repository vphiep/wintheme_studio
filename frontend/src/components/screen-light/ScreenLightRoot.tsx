import { useEffect, useState } from 'react';
import { I18nProvider, useI18n } from '../../localization';
import { tauriClient } from '../../services/tauriClient';

/** Fullscreen warm-white light (notch "flashlight"). Click, or press Esc, to turn it off. */
export function ScreenLightRoot() {
  return (
    <I18nProvider>
      <ScreenLight />
    </I18nProvider>
  );
}

function ScreenLight() {
  const { t } = useI18n();
  const [warmth, setWarmth] = useState(0.35);

  useEffect(() => {
    document.documentElement.style.background = 'transparent';
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') void tauriClient.setScreenLight(false);
      if (e.key === 'ArrowUp') setWarmth((w) => Math.max(0, w - 0.1));
      if (e.key === 'ArrowDown') setWarmth((w) => Math.min(1, w + 0.1));
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // 0 = neutral white, 1 = warm candle-ish white.
  const g = Math.round(255 - warmth * 22);
  const b = Math.round(255 - warmth * 60);

  return (
    <div
      onClick={() => void tauriClient.setScreenLight(false)}
      onWheel={(e) => setWarmth((w) => Math.min(1, Math.max(0, w + (e.deltaY > 0 ? 0.05 : -0.05))))}
      style={{
        position: 'fixed',
        inset: 0,
        cursor: 'pointer',
        background: `rgb(255, ${g}, ${b})`,
        display: 'flex',
        alignItems: 'flex-end',
        justifyContent: 'center',
        paddingBottom: 28,
        fontFamily: 'inherit',
        userSelect: 'none',
      }}
    >
      <span style={{ fontSize: 12, color: 'rgba(0,0,0,0.35)' }}>
        {t('dynamic-island:utilities.screenLightHint')}
      </span>
    </div>
  );
}
