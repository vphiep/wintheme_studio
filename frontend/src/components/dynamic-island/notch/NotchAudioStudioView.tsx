import { useEffect, useRef, useState } from 'react';
import { Camera, Headphones, Mic, MicOff, Volume2 } from 'lucide-react';
import { useI18n } from '../../../localization';
import { tauriClient } from '../../../services/tauriClient';
import type { DynamicIslandState } from '../../../types/liquidGlass';
import { useLiveTelemetry } from '../useLiveTelemetry';
import { NotchIconNavBar, type NotchHubPage } from './NotchIconNavBar';
import { formatTimerMs, playPleasantChime } from './useNotchUtilities';

interface NotchAudioStudioViewProps {
  state: DynamicIslandState;
  localMic: boolean;
  onToggleMic: () => void;
  accentHex: string;
  activePage: NotchHubPage;
  onSelectPage: (page: NotchHubPage) => void;
  onOpenQuickSettings?: () => void;
  onCollapse?: () => void;
  onActivity: () => void;
}

/**
 * Image 6: Voice & Hardware Check Studio inside the Notch / Island.
 * Includes live Windows Microphone mute toggle, real "mic in use" timer (Windows privacy tracking), Speakers chime test,
 * live Web Audio Mic input level check, and inline Webcam mirror preview.
 */
export function NotchAudioStudioView({
  state,
  localMic,
  onToggleMic,
  accentHex,
  activePage,
  onSelectPage,
  onOpenQuickSettings,
  onCollapse,
  onActivity,
}: NotchAudioStudioViewProps) {
  const { t } = useI18n();
  // Real: Windows' own "an app is using your microphone" tracking (same as the taskbar icon).
  const telemetry = useLiveTelemetry(state.telemetry, 2000);
  const micInUse = Boolean(telemetry.mic_in_use);
  const [micInUseSince, setMicInUseSince] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const [micError, setMicError] = useState<string | null>(null);
  const [speakerTesting, setSpeakerTesting] = useState(false);
  const [speakerProgress, setSpeakerProgress] = useState(0);
  const [micTesting, setMicTesting] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [speakerName, setSpeakerName] = useState<string | null>(null);
  const [micName, setMicName] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    setMicInUseSince((since) => (micInUse ? since ?? Date.now() : null));
  }, [micInUse]);

  useEffect(() => {
    if (micInUseSince === null) return;
    const id = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, [micInUseSince]);

  // Real default playback / recording device names from Windows; refreshed while open so
  // switching headsets shows up.
  useEffect(() => {
    let cancelled = false;
    const load = () =>
      tauriClient
        .getAudioDevices()
        .then((d) => {
          if (cancelled) return;
          setSpeakerName(d.output);
          setMicName(d.input);
        })
        .catch(() => undefined);
    void load();
    const id = window.setInterval(load, 5000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // Stop webcam stream on unmount or close
  useEffect(() => {
    if (!cameraOpen) {
      cameraStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      cameraStreamRef.current = null;
      return;
    }
    let cancelled = false;
    setCameraError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError(t('dynamic-island:utilities.cameraUnavailable'));
      return;
    }
    void navigator.mediaDevices
      .getUserMedia({ video: true, audio: false })
      .then((stream) => {
        if (cancelled) {
          stream.getTracks().forEach((tr) => tr.stop());
          return;
        }
        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
        }
      })
      .catch(() => {
        if (!cancelled) {
          setCameraError(t('dynamic-island:utilities.cameraUnavailable'));
        }
      });

    return () => {
      cancelled = true;
      cameraStreamRef.current?.getTracks().forEach((tr) => tr.stop());
      cameraStreamRef.current = null;
    };
  }, [cameraOpen, t]);

  const handleToggleRealMic = () => {
    onActivity();
    const nextMicActive = !localMic;
    onToggleMic();
    void tauriClient.setMicMute(!nextMicActive).catch(() => undefined);
  };

  const handleTestSpeakers = () => {
    onActivity();
    if (speakerTesting) return;
    setSpeakerTesting(true);
    setSpeakerProgress(0);
    playPleasantChime(587);
    const start = performance.now();
    const id = window.setInterval(() => {
      const p = Math.min(1, (performance.now() - start) / 700);
      setSpeakerProgress(p);
      if (p >= 1) {
        window.clearInterval(id);
        setSpeakerTesting(false);
        setSpeakerProgress(0);
      }
    }, 30);
  };

  const handleTestMic = async () => {
    onActivity();
    if (micTesting) {
      setMicTesting(false);
      setMicLevel(0);
      return;
    }
    setMicTesting(true);
    setMicError(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const ctx = new AudioContext();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const started = performance.now();

      const poll = window.setInterval(() => {
        analyser.getByteTimeDomainData(data);
        let peak = 0;
        for (let i = 0; i < data.length; i++) {
          const v = Math.abs(data[i] - 128) / 128;
          if (v > peak) peak = v;
        }
        setMicLevel(Math.min(1, peak * 2.8));
        if (performance.now() - started > 3000) {
          window.clearInterval(poll);
          stream.getTracks().forEach((tr) => tr.stop());
          void ctx.close().catch(() => undefined);
          setMicTesting(false);
          setMicLevel(0);
        }
      }, 60);
    } catch {
      // No fake level: tell the user the mic could not be opened (no device / privacy blocked).
      setMicTesting(false);
      setMicLevel(0);
      setMicError(t('dynamic-island:utilities.micTestFailed'));
    }
  };

  return (
    <div
      className="flex h-full flex-col justify-between px-4 pb-2.5 pt-3"
      onClick={(e) => {
        e.stopPropagation();
        onActivity();
      }}
    >
      <div className="flex items-center justify-center gap-2 pb-1">
        {micInUseSince !== null ? (
          <span
            className="inline-flex items-center gap-1.5 font-tabular text-[19px] font-bold leading-none"
            title={t('dynamic-island:utilities.micInUse')}
          >
            <span className="h-2 w-2 animate-pulse rounded-full bg-amber-400" />
            {formatTimerMs(Math.max(0, now - micInUseSince))}
          </span>
        ) : (
          <span className="text-[12px] font-semibold opacity-70">{t('dynamic-island:utilities.micIdle')}</span>
        )}
        <span
          className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
            localMic
              ? 'border-emerald-400/50 bg-emerald-500/20 text-emerald-300'
              : 'border-rose-400/50 bg-rose-500/20 text-rose-300'
          }`}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${
              localMic ? 'bg-emerald-400' : 'bg-rose-400'
            }`}
          />
          {localMic ? t('dynamic-island:expanded.micOn') : t('dynamic-island:expanded.muted')}
        </span>
      </div>

      <div className="flex flex-1 items-center gap-4 py-1">
        {/* Left: Giant Red / Emerald Circular Mic Control */}
        <div className="flex w-[112px] shrink-0 flex-col items-center justify-center text-center">
          <button
            type="button"
            onClick={handleToggleRealMic}
            aria-label={localMic ? t('dynamic-island:expanded.micActive') : t('dynamic-island:expanded.micMuted')}
            className={`flex h-16 w-16 items-center justify-center rounded-full shadow-lg transition hover:scale-105 active:scale-95 ${
              localMic ? 'bg-emerald-500 text-slate-950' : 'bg-rose-500 text-white'
            }`}
          >
            {localMic ? <Mic className="h-7 w-7" /> : <MicOff className="h-7 w-7" />}
          </button>
          <p
            className={`mt-1.5 text-[11px] font-semibold ${
              localMic ? 'text-emerald-300' : 'text-rose-400'
            }`}
          >
            {localMic ? t('dynamic-island:expanded.micOn') : t('dynamic-island:expanded.muted')}
          </p>
          <p className="text-[10px] opacity-70">{t('dynamic-island:utilities.clickToTalk')}</p>
        </div>

        {/* Right: Device Check Panel OR Inline Camera Preview */}
        {cameraOpen ? (
          <div className="relative flex h-[112px] flex-1 flex-col items-center justify-center overflow-hidden rounded-2xl border border-white/15 bg-black/50">
            {cameraError ? (
              <div className="space-y-1.5 px-3 text-center text-[11px]">
                <p className="opacity-75">{cameraError}</p>
                <div className="flex justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => void tauriClient.launchAppShortcut('microsoft.windows.camera:')}
                    className="rounded-full bg-white/15 px-3 py-1 text-[10px] font-semibold hover:bg-white/25"
                  >
                    {t('dynamic-island:utilities.openCameraApp')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCameraOpen(false)}
                    className="rounded-full bg-white/10 px-3 py-1 text-[10px] hover:bg-white/20"
                  >
                    {t('common:actions.close')}
                  </button>
                </div>
              </div>
            ) : (
              <>
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="h-full w-full -scale-x-100 object-cover"
                />
                <button
                  type="button"
                  onClick={() => setCameraOpen(false)}
                  className="absolute right-2 top-2 rounded-full bg-black/65 px-2.5 py-0.5 text-[10px] font-medium text-white hover:bg-black/85"
                >
                  {t('common:actions.close')}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-2 text-[11px]">
            {/* Speakers Check Row */}
            <div className="relative flex items-center justify-between overflow-hidden rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/10">
              {speakerProgress > 0 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 bg-sky-400/25 transition-[width] duration-75"
                  style={{ width: `${Math.round(speakerProgress * 100)}%` }}
                />
              )}
              <div className="relative z-10 flex min-w-0 items-center gap-2">
                <Headphones className="h-3.5 w-3.5 shrink-0 opacity-85" />
                <span className="truncate font-medium" title={speakerName ?? undefined}>
                  {speakerName ?? t('dynamic-island:utilities.noOutputDevice')}
                </span>
              </div>
              <button
                type="button"
                onClick={handleTestSpeakers}
                className="relative z-10 rounded-lg bg-white/12 px-2.5 py-0.5 text-[10px] font-semibold hover:bg-white/22"
              >
                {speakerTesting ? '…' : t('dynamic-island:utilities.test')}
              </button>
            </div>

            {/* Microphone Check Row */}
            <div className="relative flex items-center justify-between overflow-hidden rounded-xl bg-white/10 px-3 py-2 ring-1 ring-white/10">
              {micLevel > 0 && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 left-0 bg-emerald-400/25 transition-[width] duration-75"
                  style={{ width: `${Math.round(micLevel * 100)}%` }}
                />
              )}
              <div className="relative z-10 flex min-w-0 items-center gap-2">
                {localMic ? (
                  <Volume2 className="h-3.5 w-3.5 shrink-0 text-emerald-300" />
                ) : (
                  <MicOff className="h-3.5 w-3.5 shrink-0 opacity-75" />
                )}
                <span
                  className={`truncate font-medium ${micError ? 'text-rose-300' : ''}`}
                  title={micError ?? micName ?? undefined}
                >
                  {micError ?? micName ?? t('dynamic-island:utilities.noInputDevice')}
                </span>
              </div>
              <button
                type="button"
                onClick={() => void handleTestMic()}
                className="relative z-10 rounded-lg bg-white/12 px-2.5 py-0.5 text-[10px] font-semibold hover:bg-white/22"
              >
                {micTesting ? t('common:actions.live') : t('dynamic-island:utilities.test')}
              </button>
            </div>

            {/* Check Camera Button */}
            <button
              type="button"
              onClick={() => {
                onActivity();
                setCameraOpen(true);
              }}
              className="inline-flex w-fit items-center gap-2 rounded-xl bg-white/10 px-3 py-1.5 font-medium ring-1 ring-white/10 transition hover:bg-white/18"
            >
              <Camera className="h-3.5 w-3.5" />
              <span>{t('dynamic-island:utilities.checkCamera')}</span>
            </button>
          </div>
        )}
      </div>

      <NotchIconNavBar
        variant="dock"
        activePage={activePage}
        onSelectPage={onSelectPage}
        onOpenQuickSettings={onOpenQuickSettings}
        onCollapse={onCollapse}
        onActivity={onActivity}
        accentHex={accentHex}
      />
    </div>
  );
}
