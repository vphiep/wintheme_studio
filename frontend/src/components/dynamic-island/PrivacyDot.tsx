import { useI18n } from '../../localization';
import type { SystemTelemetry } from '../../types/liquidGlass';
import { PRIVACY_DOT_COLORS, privacyIndicator } from './privacyIndicator';

/**
 * Green dot = an app is using the camera, orange dot = the microphone (iPhone convention), from
 * Windows' own privacy tracking. With `showName`, the app's name is shown next to it.
 */
export function PrivacyDot({
  telemetry,
  showName = false,
}: {
  telemetry: SystemTelemetry;
  showName?: boolean;
}) {
  const { t } = useI18n();
  const indicator = privacyIndicator(telemetry);
  if (!indicator) return null;
  const color = PRIVACY_DOT_COLORS[indicator.kind];
  const describe = (key: string, apps: string[]) =>
    apps.length > 0 ? `${t(key)}: ${apps.join(', ')}` : t(key);
  const description = [
    indicator.cameraApps.length > 0 || indicator.kind === 'camera'
      ? describe('dynamic-island:notch.privacyCamera', indicator.cameraApps)
      : null,
    indicator.micApps.length > 0 || indicator.kind === 'mic'
      ? describe('dynamic-island:notch.privacyMic', indicator.micApps)
      : null,
  ]
    .filter(Boolean)
    .join(' · ');
  const name = indicator.apps[0];

  return (
    <span
      role="img"
      aria-label={description}
      title={description}
      data-privacy-indicator={indicator.kind}
      className="flex min-w-0 shrink-0 items-center gap-1"
    >
      <span
        className="h-1.5 w-1.5 shrink-0 rounded-full"
        style={{ background: color, boxShadow: `0 0 6px ${color}` }}
      />
      {showName && name && (
        <span className="max-w-[84px] truncate text-[10px] font-semibold leading-none" style={{ color }}>
          {name}
        </span>
      )}
    </span>
  );
}
