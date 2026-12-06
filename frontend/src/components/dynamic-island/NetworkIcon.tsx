import { Cable, Signal, Wifi, WifiOff } from 'lucide-react';
import type { SystemTelemetry } from '../../types/liquidGlass';

/**
 * Network glyph driven by the real Windows connection profile: Wi-Fi, Ethernet (cable),
 * cellular, or offline (rose). Tooltip shows the SSID / profile name.
 */
export function NetworkIcon({
  telemetry,
  className = 'h-3 w-3',
  onlineClassName = '',
}: {
  telemetry: Pick<SystemTelemetry, 'network_connected' | 'network_label' | 'network_type'>;
  className?: string;
  onlineClassName?: string;
}) {
  const label = telemetry.network_label || '';
  if (!telemetry.network_connected || telemetry.network_type === 'none') {
    return <WifiOff className={`${className} text-rose-400`} aria-label={label} />;
  }
  const Icon =
    telemetry.network_type === 'ethernet' ? Cable : telemetry.network_type === 'cellular' ? Signal : Wifi;
  return (
    <span title={label} className="inline-flex">
      <Icon className={`${className} ${onlineClassName}`} aria-label={label} />
    </span>
  );
}
