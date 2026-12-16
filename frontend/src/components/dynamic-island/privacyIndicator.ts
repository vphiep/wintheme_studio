import type { SystemTelemetry } from '../../types/liquidGlass';

export type PrivacyIndicatorKind = 'camera' | 'mic';

export interface PrivacyIndicator {
  kind: PrivacyIndicatorKind;
  /** Apps holding the device, for the tooltip / hover label (may be empty if Windows gave none). */
  apps: string[];
  /** Every app using the microphone or camera, for the accessible description. */
  micApps: string[];
  cameraApps: string[];
}

/**
 * iPhone convention: a green dot while the camera is in use (it usually brings the mic along),
 * otherwise an orange dot while the microphone is in use.
 */
export function privacyIndicator(
  t: Pick<SystemTelemetry, 'mic_in_use' | 'camera_in_use' | 'mic_apps' | 'camera_apps'>,
): PrivacyIndicator | null {
  const micApps = t.mic_apps ?? [];
  const cameraApps = t.camera_apps ?? [];
  if (t.camera_in_use || cameraApps.length > 0)
    return { kind: 'camera', apps: cameraApps, micApps, cameraApps };
  if (t.mic_in_use || micApps.length > 0) return { kind: 'mic', apps: micApps, micApps, cameraApps };
  return null;
}

export const PRIVACY_DOT_COLORS: Record<PrivacyIndicatorKind, string> = {
  camera: '#22C55E',
  mic: '#FB923C',
};
