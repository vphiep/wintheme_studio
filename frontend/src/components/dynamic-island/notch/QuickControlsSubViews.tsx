import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowLeft,
  Bluetooth,
  Check,
  ExternalLink,
  Headphones,
  Keyboard,
  Lock,
  Mic,
  MicOff,
  RefreshCw,
  Smartphone,
  Speaker,
  Volume2,
  VolumeX,
  Wifi,
  WifiHigh,
  WifiLow,
  WifiOff,
  WifiZero,
} from 'lucide-react';
import { useI18n } from '../../../localization';
import { formatIpcError, tauriClient } from '../../../services/tauriClient';
import type {
  AudioMixerSession,
  AudioOutputDevice,
  BluetoothDeviceInfo,
  QuickControlsSnapshot,
  WifiNetworkInfo,
} from '../../../types/liquidGlass';
import { AppIcon } from './AppIcon';
import { getQuickActiveTone } from './quickColor';

function SubViewHeader({
  title,
  onBack,
  onRefresh,
  refreshing = false,
  settingsPage,
  extra,
  onActivity,
}: {
  title: string;
  onBack: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
  settingsPage?: string;
  extra?: ReactNode;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  return (
    <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2 border-b border-glass-border pb-1.5">
      <div className="flex min-w-0 items-center gap-1.5">
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onActivity();
            onBack();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          aria-label={t('dynamic-island:quickControls.back')}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover hover:text-fg-interactive-hover"
        >
          <ArrowLeft className="h-3.5 w-3.5" />
        </button>
        <span className="truncate text-[12.5px] font-semibold text-fg-primary">{title}</span>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        {extra}
        {onRefresh && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              onRefresh();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-glass-subtle text-fg-icon transition hover:bg-glass-hover hover:text-fg-interactive-hover"
            aria-label="Refresh"
          >
            <RefreshCw className={`h-3 w-3 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
        {settingsPage && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onActivity();
              void tauriClient.openWindowsSettingsPage(settingsPage);
            }}
            onPointerDown={(e) => e.stopPropagation()}
            title={t('dynamic-island:quickControls.openWindowsSettings')}
            aria-label={t('dynamic-island:quickControls.openWindowsSettings')}
            className="flex h-6 w-6 items-center justify-center rounded-full bg-glass-subtle text-fg-icon-muted transition hover:bg-glass-hover hover:text-fg-interactive-hover"
          >
            <ExternalLink className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}

function WifiSignalIcon({ signal }: { signal: number }) {
  if (signal >= 70) return <Wifi className="h-3.5 w-3.5 text-fg-info" />;
  if (signal >= 45) return <WifiHigh className="h-3.5 w-3.5 text-fg-icon" />;
  if (signal >= 20) return <WifiLow className="h-3.5 w-3.5 text-fg-secondary" />;
  return <WifiZero className="h-3.5 w-3.5 text-fg-icon-muted" />;
}

export function WifiSubView({
  wifiOn,
  activeColor,
  onToggleRadio,
  onBack,
  onActivity,
}: {
  wifiOn: boolean | null;
  activeColor?: string;
  onToggleRadio: () => Promise<void>;
  onBack: () => void;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const [loading, setLoading] = useState(true);
  const [networks, setNetworks] = useState<WifiNetworkInfo[]>([]);
  const [radioState, setRadioState] = useState<boolean | null>(wifiOn);
  const [promptSsid, setPromptSsid] = useState<string | null>(null);
  const [password, setPassword] = useState('');
  const [busySsid, setBusySsid] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async (scan = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await tauriClient.listWifiNetworks(scan);
      setRadioState(res.wifi_on);
      setNetworks(res.networks);
    } catch (err) {
      setErrorMsg(formatIpcError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(true);
  }, []);

  const handleConnect = async (net: WifiNetworkInfo, pass?: string) => {
    onActivity();
    if (net.secured && !net.has_profile && pass === undefined) {
      setPromptSsid(net.ssid);
      setPassword('');
      setErrorMsg(null);
      return;
    }
    setBusySsid(net.ssid);
    setErrorMsg(null);
    try {
      await tauriClient.connectWifiNetwork({
        ssid: net.ssid,
        password: pass,
        authLabel: net.auth_label,
      });
      setPromptSsid(null);
      setPassword('');
      window.setTimeout(() => void load(false), 900);
    } catch (err) {
      setErrorMsg(formatIpcError(err));
    } finally {
      setBusySsid(null);
    }
  };

  const handleDisconnect = async () => {
    onActivity();
    setErrorMsg(null);
    try {
      await tauriClient.disconnectWifiNetwork();
      window.setTimeout(() => void load(false), 500);
    } catch (err) {
      setErrorMsg(formatIpcError(err));
    }
  };

  return (
    <div className="flex h-full w-full flex-col px-3.5 pb-2.5 pt-1" onClick={(e) => e.stopPropagation()}>
      <SubViewHeader
        title={t('dynamic-island:quickControls.wifi')}
        onBack={onBack}
        onRefresh={() => void load(true)}
        refreshing={loading}
        settingsPage="wifi"
        onActivity={onActivity}
        extra={
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void onToggleRadio().then(() => void load(false));
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition ${
              radioState !== false ? '' : 'bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-interactive-hover'
            }`}
            style={
              radioState !== false
                ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                : undefined
            }
          >
            {radioState !== false ? 'ON' : 'OFF'}
          </button>
        }
      />

      {errorMsg && (
        <div className="mb-1 truncate rounded-lg bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-danger">
          {errorMsg}
        </div>
      )}

      <div
        className="flex-1 space-y-1 overflow-y-auto pr-1"
        onWheel={(e) => e.stopPropagation()}
      >
        {radioState === false || (!loading && networks.length === 0) ? (
          <div className="flex h-full flex-col items-center justify-center gap-1.5 text-center text-[11px] text-fg-muted">
            <WifiOff className="h-5 w-5 text-fg-icon-muted" />
            <span>{t('dynamic-island:quickControls.noWifiFound')}</span>
          </div>
        ) : (
          networks.map((net) => {
            const isPrompting = promptSsid === net.ssid;
            const isBusy = busySsid === net.ssid;
            return (
              <div
                key={net.ssid}
                className={`rounded-xl border px-2.5 py-1.5 transition ${
                  net.connected
                    ? ''
                    : 'border-glass-border bg-glass-subtle hover:bg-glass-hover'
                }`}
                style={
                  net.connected
                    ? {
                        borderColor: activeTone.softBorder,
                        backgroundColor: activeTone.softBg,
                      }
                    : undefined
                }
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-2">
                    <WifiSignalIcon signal={net.signal_percent} />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="truncate text-[11.5px] font-medium text-fg-primary">
                          {net.ssid}
                        </span>
                        {net.secured && <Lock className="h-2.5 w-2.5 shrink-0 text-fg-icon-muted" />}
                      </div>
                      <span className="text-[9.5px] text-fg-secondary">
                        {net.connected
                          ? t('dynamic-island:quickControls.connected')
                          : net.has_profile
                          ? `${t('dynamic-island:quickControls.saved')} · ${net.signal_percent}%`
                          : `${net.auth_label} · ${net.signal_percent}%`}
                      </span>
                    </div>
                  </div>

                  {net.connected ? (
                    <button
                      type="button"
                      onClick={() => void handleDisconnect()}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="shrink-0 rounded-full bg-glass-subtle px-2.5 py-1 text-[10px] font-medium text-fg-interactive transition hover:bg-glass-hover hover:text-fg-danger"
                    >
                      {t('dynamic-island:quickControls.disconnect')}
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleConnect(net)}
                      onPointerDown={(e) => e.stopPropagation()}
                      className="shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold transition hover:opacity-90 disabled:opacity-50"
                      style={{ backgroundColor: activeTone.hex, color: activeTone.textColor }}
                    >
                      {isBusy
                        ? t('dynamic-island:quickControls.connecting')
                        : t('dynamic-island:quickControls.connect')}
                    </button>
                  )}
                </div>

                {isPrompting && (
                  <form
                    className="mt-1.5 flex items-center gap-1.5"
                    onSubmit={(e) => {
                      e.preventDefault();
                      void handleConnect(net, password);
                    }}
                  >
                    <input
                      type="password"
                      value={password}
                      onChange={(e) => {
                        onActivity();
                        setPassword(e.target.value);
                      }}
                      placeholder={t('dynamic-island:quickControls.passwordPlaceholder')}
                      autoFocus
                      className="min-w-0 flex-1 rounded-lg border border-glass-border-strong bg-glass-subtle px-2 py-1 text-[11px] text-fg-primary outline-none placeholder:text-fg-placeholder"
                    />
                    <button
                      type="submit"
                      disabled={isBusy || !password}
                      className="shrink-0 rounded-lg px-2.5 py-1 text-[10.5px] font-semibold disabled:opacity-45"
                      style={{ backgroundColor: activeTone.hex, color: activeTone.textColor }}
                    >
                      {t('dynamic-island:quickControls.join')}
                    </button>
                  </form>
                )}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

function BluetoothCategoryIcon({ category, connected }: { category: string; connected: boolean }) {
  const cls = `h-3.5 w-3.5 ${connected ? 'text-fg-info' : 'text-fg-icon'}`;
  if (category === 'audio') return <Headphones className={cls} />;
  if (category === 'peripheral') return <Keyboard className={cls} />;
  if (category === 'phone') return <Smartphone className={cls} />;
  return <Bluetooth className={cls} />;
}

export function BluetoothSubView({
  bluetoothOn,
  activeColor,
  onToggleRadio,
  onBack,
  onActivity,
}: {
  bluetoothOn: boolean | null;
  activeColor?: string;
  onToggleRadio: () => Promise<void>;
  onBack: () => void;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const [loading, setLoading] = useState(true);
  const [devices, setDevices] = useState<BluetoothDeviceInfo[]>([]);
  const [radioState, setRadioState] = useState<boolean | null>(bluetoothOn);
  const [busyAddr, setBusyAddr] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const load = async (scan = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await tauriClient.listBluetoothDevices(scan);
      setRadioState(res.bluetooth_on);
      setDevices(res.devices);
    } catch (err) {
      setErrorMsg(formatIpcError(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(false);
  }, []);

  const handleToggleDevice = async (dev: BluetoothDeviceInfo) => {
    onActivity();
    setBusyAddr(dev.address);
    setErrorMsg(null);
    try {
      await tauriClient.connectBluetoothDevice(dev.address, !dev.connected);
      window.setTimeout(() => void load(false), 700);
    } catch (err) {
      setErrorMsg(formatIpcError(err));
    } finally {
      setBusyAddr(null);
    }
  };

  return (
    <div className="flex h-full w-full flex-col px-3.5 pb-2.5 pt-1" onClick={(e) => e.stopPropagation()}>
      <SubViewHeader
        title={t('dynamic-island:quickControls.bluetooth')}
        onBack={onBack}
        onRefresh={() => void load(true)}
        refreshing={loading}
        settingsPage="bluetooth"
        onActivity={onActivity}
        extra={
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void onToggleRadio().then(() => void load(false));
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold transition ${
              radioState !== false ? '' : 'bg-glass-subtle text-fg-secondary hover:bg-glass-hover hover:text-fg-interactive-hover'
            }`}
            style={
              radioState !== false
                ? { backgroundColor: activeTone.hex, color: activeTone.textColor }
                : undefined
            }
          >
            {radioState !== false ? 'ON' : 'OFF'}
          </button>
        }
      />

      {errorMsg && (
        <div className="mb-1 truncate rounded-lg bg-glass-subtle px-2 py-0.5 text-[10px] text-fg-danger">
          {errorMsg}
        </div>
      )}

      <div className="flex-1 space-y-1 overflow-y-auto pr-1" onWheel={(e) => e.stopPropagation()}>
        {!loading && devices.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-[11px] text-fg-muted">
            <Bluetooth className="h-5 w-5 text-fg-icon-muted" />
            <span>{t('dynamic-island:quickControls.noBluetoothFound')}</span>
            <button
              type="button"
              onClick={() => void tauriClient.openWindowsSettingsPage('bluetooth')}
              className="rounded-full bg-glass-subtle px-3 py-1 text-[10.5px] font-medium text-fg-primary hover:bg-glass-hover"
            >
              {t('dynamic-island:quickControls.pairNewDevice')}
            </button>
          </div>
        ) : (
          devices.map((dev) => {
            const busy = busyAddr === dev.address;
            return (
              <div
                key={dev.id}
                className={`flex items-center justify-between gap-2 rounded-xl border px-2.5 py-1.5 transition ${
                  dev.connected
                    ? 'border-glass-border-strong bg-glass-active'
                    : 'border-glass-border bg-glass-subtle hover:bg-glass-hover'
                }`}
              >
                <div className="flex min-w-0 items-center gap-2">
                  <BluetoothCategoryIcon category={dev.category} connected={dev.connected} />
                  <div className="min-w-0">
                    <div className="truncate text-[11.5px] font-medium text-fg-primary">{dev.name}</div>
                    <div className="text-[9.5px] text-fg-secondary">
                      {dev.connected
                        ? t('dynamic-island:quickControls.connected')
                        : dev.paired
                        ? t('dynamic-island:quickControls.paired')
                        : dev.address}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleToggleDevice(dev)}
                  onPointerDown={(e) => e.stopPropagation()}
                  className={`shrink-0 rounded-full px-2.5 py-1 text-[10px] font-semibold transition disabled:opacity-50 ${
                    dev.connected
                      ? 'bg-glass-subtle text-fg-interactive hover:bg-glass-hover hover:text-fg-danger'
                      : 'hover:opacity-90'
                  }`}
                  style={
                    dev.connected
                      ? undefined
                      : { backgroundColor: activeTone.hex, color: activeTone.textColor }
                  }
                >
                  {busy
                    ? t('dynamic-island:quickControls.connecting')
                    : dev.connected
                    ? t('dynamic-island:quickControls.disconnect')
                    : t('dynamic-island:quickControls.connect')}
                </button>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function VolumeMixerSubView({
  localVol,
  localMuted,
  activeColor,
  onVolumeChange,
  onToggleMute,
  onBack,
  onActivity,
}: {
  localVol: number;
  localMuted: boolean;
  activeColor?: string;
  onVolumeChange: (val: number) => void;
  onToggleMute: () => void;
  onBack: () => void;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const [loading, setLoading] = useState(true);
  const [sessions, setSessions] = useState<AudioMixerSession[]>([]);

  const load = async () => {
    setLoading(true);
    try {
      const list = await tauriClient.getAudioMixerSessions();
      setSessions(list);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const updateSession = (sessionId: string, volumePercent?: number, muted?: boolean) => {
    onActivity();
    setSessions((prev) =>
      prev.map((s) =>
        s.session_id === sessionId
          ? {
              ...s,
              volume_percent: volumePercent ?? s.volume_percent,
              muted: muted ?? s.muted,
            }
          : s
      )
    );
    void tauriClient.setAudioSessionVolume({ sessionId, volumePercent, muted });
  };

  return (
    <div className="flex h-full w-full flex-col px-3.5 pb-2.5 pt-1" onClick={(e) => e.stopPropagation()}>
      <SubViewHeader
        title={t('dynamic-island:quickControls.volumeMixer')}
        onBack={onBack}
        onRefresh={() => void load()}
        refreshing={loading}
        settingsPage="audio_mixer"
        onActivity={onActivity}
      />

      {/* Master row */}
      <div
        className="mb-1.5 flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-1.5"
        style={{ borderColor: activeTone.softBorder, backgroundColor: activeTone.softBg }}
      >
        <button
          type="button"
          onClick={() => {
            onActivity();
            onToggleMute();
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-glass-subtle text-fg-icon"
        >
          {localMuted || localVol === 0 ? (
            <VolumeX className="h-3.5 w-3.5 text-fg-danger" />
          ) : (
            <Volume2 className="h-3.5 w-3.5" />
          )}
        </button>
        <span className="w-[104px] shrink-0 truncate text-[11px] font-semibold text-fg-primary">
          {t('dynamic-island:quickControls.master')}
        </span>
        <input
          type="range"
          min={0}
          max={100}
          value={localMuted ? 0 : localVol}
          onChange={(e) => {
            onActivity();
            onVolumeChange(Number(e.target.value));
          }}
          onPointerDown={(e) => e.stopPropagation()}
          className="h-1.5 flex-1 cursor-pointer"
          style={{ accentColor: activeTone.hex }}
        />
        <span className="font-tabular w-8 shrink-0 text-right text-[10.5px] text-fg-secondary">
          {localMuted ? 0 : localVol}%
        </span>
      </div>

      <div className="flex-1 space-y-1 overflow-y-auto pr-1" onWheel={(e) => e.stopPropagation()}>
        {!loading && sessions.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[11px] text-fg-muted">
            {t('dynamic-island:quickControls.noAudioSessions')}
          </div>
        ) : (
          sessions.map((s) => (
            <div
              key={s.session_id}
              className="flex items-center gap-2 rounded-xl border border-glass-border bg-glass-subtle px-2.5 py-1.5"
            >
              <button
                type="button"
                onClick={() => updateSession(s.session_id, undefined, !s.muted)}
                onPointerDown={(e) => e.stopPropagation()}
                className="relative flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-glass-subtle"
              >
                {s.icon_uri ? (
                  <AppIcon
                    name={s.name}
                    iconUri={s.icon_uri}
                    size={16}
                    className="rounded"
                    fallback={<Volume2 className="h-3 w-3 text-fg-icon" />}
                  />
                ) : s.muted ? (
                  <VolumeX className="h-3 w-3 text-fg-danger" />
                ) : (
                  <Volume2 className="h-3 w-3 text-fg-icon" />
                )}
                {s.muted && s.icon_uri && (
                  <span className="absolute -bottom-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-fg-danger ring-1 ring-glass-border" />
                )}
              </button>
              <div className="flex w-[98px] shrink-0 items-center gap-1">
                {s.active && <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-fg-success" />}
                <span className="truncate text-[11px] text-fg-primary">{s.name}</span>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                value={s.muted ? 0 : s.volume_percent}
                onChange={(e) => updateSession(s.session_id, Number(e.target.value), false)}
                onPointerDown={(e) => e.stopPropagation()}
                className="h-1.5 flex-1 cursor-pointer"
                style={{ accentColor: activeTone.hex }}
              />
              <span className="font-tabular w-8 shrink-0 text-right text-[10.5px] text-fg-secondary">
                {s.muted ? 0 : s.volume_percent}%
              </span>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

export function DeviceChooserSubView({
  kind,
  devices,
  activeColor,
  micMuted,
  micVolume,
  onToggleMic,
  onMicVolumeChange,
  onSelect,
  onBack,
  onActivity,
}: {
  kind: 'output' | 'input';
  devices: AudioOutputDevice[];
  activeColor?: string;
  micMuted?: boolean;
  micVolume?: number;
  onToggleMic?: () => void;
  onMicVolumeChange?: (pct: number) => void;
  onSelect: (deviceId: string) => Promise<void>;
  onBack: () => void;
  onActivity: () => void;
}) {
  const { t } = useI18n();
  const activeTone = getQuickActiveTone(activeColor);
  const snapTitle =
    kind === 'input'
      ? t('dynamic-island:quickControls.micChooser')
      : t('dynamic-island:quickControls.soundSettings');

  return (
    <div className="flex h-full w-full flex-col px-3.5 pb-2.5 pt-1" onClick={(e) => e.stopPropagation()}>
      <SubViewHeader
        title={snapTitle}
        onBack={onBack}
        settingsPage="sound"
        onActivity={onActivity}
      />

      {kind === 'input' && (
        <div
          className="mb-1.5 flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-1.5"
          style={{ borderColor: activeTone.softBorder, backgroundColor: activeTone.softBg }}
        >
          <button
            type="button"
            onClick={() => {
              onActivity();
              onToggleMic?.();
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-glass-subtle text-fg-icon"
          >
            {micMuted ? <MicOff className="h-3.5 w-3.5 text-fg-danger" /> : <Mic className="h-3.5 w-3.5" />}
          </button>
          <span className="w-[82px] shrink-0 truncate text-[11px] font-medium text-fg-primary">
            {t('dynamic-island:quickControls.micLevel')}
          </span>
          <input
            type="range"
            min={0}
            max={100}
            value={micMuted ? 0 : micVolume ?? 100}
            onChange={(e) => {
              onActivity();
              onMicVolumeChange?.(Number(e.target.value));
            }}
            onPointerDown={(e) => e.stopPropagation()}
            className="h-1.5 flex-1 cursor-pointer"
            style={{ accentColor: activeTone.hex }}
          />
          <span className="font-tabular w-8 shrink-0 text-right text-[10.5px] text-fg-secondary">
            {micMuted ? 0 : micVolume ?? 100}%
          </span>
        </div>
      )}

      <div className="flex-1 space-y-1 overflow-y-auto pr-1" onWheel={(e) => e.stopPropagation()}>
        {devices.length === 0 ? (
          <div className="flex h-full items-center justify-center text-[11px] text-fg-muted">
            {kind === 'input'
              ? t('dynamic-island:quickControls.noInputDevice')
              : t('dynamic-island:utilities.noOutputDevice')}
          </div>
        ) : (
          devices.map((dev) => (
            <button
              key={dev.id}
              type="button"
              onClick={() => void onSelect(dev.id)}
              onPointerDown={(e) => e.stopPropagation()}
              className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-[11.5px] transition ${
                dev.is_default
                  ? 'text-fg-primary'
                  : 'border-glass-border bg-glass-subtle text-fg-interactive hover:bg-glass-hover hover:text-fg-interactive-hover'
              }`}
              style={
                dev.is_default
                  ? { borderColor: activeTone.softBorder, backgroundColor: activeTone.softBg }
                  : undefined
              }
            >
              <div className="flex min-w-0 items-center gap-2">
                {kind === 'input' ? (
                  <Mic className="h-3.5 w-3.5 shrink-0 text-fg-icon-muted" />
                ) : (
                  <Speaker className="h-3.5 w-3.5 shrink-0 text-fg-icon-muted" />
                )}
                <span className="truncate">{dev.name}</span>
              </div>
              {dev.is_default && (
                <Check className="h-3.5 w-3.5 shrink-0" style={{ color: activeTone.hex }} />
              )}
            </button>
          ))
        )}
      </div>
    </div>
  );
}

export type QuickControlsSubView = 'grid' | 'wifi' | 'bluetooth' | 'mixer' | 'mic' | 'outputs';
export type { QuickControlsSnapshot };
