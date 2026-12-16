import { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { ImageUp, Loader2, ScanLine, X } from 'lucide-react';
import { useI18n } from '../../localization';
import { StudioButton } from '../studio/StudioPrimitives';

type ScanState = 'starting' | 'scanning' | 'no_camera' | 'denied';

type QrDecoder = (source: CanvasImageSource, width: number, height: number) => Promise<string | null>;

const MAX_DECODE_WIDTH = 720;
const SCAN_INTERVAL_MS = 180;

interface BarcodeDetectorLike {
  detect(source: CanvasImageSource): Promise<Array<{ rawValue: string }>>;
}

/**
 * Native BarcodeDetector where the WebView provides it; otherwise jsQR (loaded on demand so it
 * never weighs on the main bundle). Frames are decoded locally and never stored or uploaded.
 */
async function createDecoder(canvas: HTMLCanvasElement): Promise<QrDecoder> {
  const Ctor = (
    window as unknown as {
      BarcodeDetector?: new (o: { formats: string[] }) => BarcodeDetectorLike;
    }
  ).BarcodeDetector;
  if (Ctor) {
    try {
      const formats: string[] =
        (await (
          Ctor as unknown as { getSupportedFormats?: () => Promise<string[]> }
        ).getSupportedFormats?.()) ?? [];
      if (formats.includes('qr_code')) {
        const detector = new Ctor({ formats: ['qr_code'] });
        return async (source) => {
          const codes = await detector.detect(source);
          return codes[0]?.rawValue ?? null;
        };
      }
    } catch {
      // fall through to jsQR
    }
  }
  const { default: jsQR } = await import('jsqr');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  return async (source, width, height) => {
    if (!ctx || width <= 0 || height <= 0) return null;
    const scale = Math.min(1, MAX_DECODE_WIDTH / width);
    const w = Math.max(1, Math.round(width * scale));
    const h = Math.max(1, Math.round(height * scale));
    canvas.width = w;
    canvas.height = h;
    ctx.drawImage(source, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h);
    return jsQR(img.data, w, h, { inversionAttempts: 'attemptBoth' })?.data ?? null;
  };
}

function looksLikeLink(text: string): boolean {
  return /(https?:\/\/|spotify:)/i.test(text) || /^[a-z0-9.-]+\.[a-z]{2,}\//i.test(text.trim());
}

export function QrScannerDialog({
  onResult,
  onClose,
}: {
  onResult: (text: string) => void;
  onClose: () => void;
}) {
  const { t } = useI18n();
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const decoderRef = useRef<Promise<QrDecoder> | null>(null);
  const [state, setState] = useState<ScanState>('starting');
  const [message, setMessage] = useState<string | null>(null);

  const getDecoder = useCallback(() => {
    if (!canvasRef.current) canvasRef.current = document.createElement('canvas');
    if (!decoderRef.current) decoderRef.current = createDecoder(canvasRef.current);
    return decoderRef.current;
  }, []);

  // Refs keep the camera effect stable across parent re-renders (no restart per render).
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;
  const tRef = useRef(t);
  tRef.current = t;

  const deliver = useCallback((text: string | null) => {
    if (!text) return false;
    if (!looksLikeLink(text)) {
      setMessage(tRef.current('library:qr.notLink'));
      return false;
    }
    onResultRef.current(text);
    return true;
  }, []);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer: number | null = null;
    let stopped = false;
    let busy = false;

    const start = async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState('no_camera');
        return;
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: 'environment',
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });
      } catch (err) {
        const name = (err as { name?: string })?.name;
        setState(name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'no_camera');
        return;
      }
      if (stopped) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play().catch(() => undefined);
      setState('scanning');
      const decode = await getDecoder();
      timer = window.setInterval(async () => {
        if (busy || stopped || video.readyState < 2) return;
        busy = true;
        try {
          const text = await decode(video, video.videoWidth, video.videoHeight);
          if (!stopped && deliver(text)) stopped = true;
        } catch {
          // transient decode failure: keep scanning
        } finally {
          busy = false;
        }
      }, SCAN_INTERVAL_MS);
    };
    void start();

    return () => {
      stopped = true;
      if (timer !== null) window.clearInterval(timer);
      stream?.getTracks().forEach((tr) => tr.stop());
    };
  }, [deliver, getDecoder]);

  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const decodeFile = async (file: File) => {
    setMessage(null);
    try {
      const bitmap = await createImageBitmap(file);
      const decode = await getDecoder();
      const text = await decode(bitmap, bitmap.width, bitmap.height);
      bitmap.close();
      if (!text) setMessage(t('library:qr.noCode'));
      else deliver(text);
    } catch {
      setMessage(t('library:qr.noCode'));
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('library:qr.title')}
    >
      <motion.div
        initial={{ opacity: 0, scale: 0.96, y: 6 }}
        animate={{ opacity: 1, scale: 1, y: 0 }}
        transition={{ duration: 0.15 }}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md rounded-xl border border-[var(--border-default)] bg-[var(--surface-1)] p-4 shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 pb-3">
          <div>
            <h3 className="text-sm font-semibold text-[var(--text-primary)]">{t('library:qr.title')}</h3>
            <p className="mt-0.5 text-[11px] text-[var(--text-secondary)]">{t('library:qr.hint')}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('library:qr.close')}
            className="rounded-md p-1 text-[var(--text-muted)] hover:bg-[var(--hover-bg)] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="relative aspect-video overflow-hidden rounded-lg border border-[var(--border-subtle)] bg-black">
          <video ref={videoRef} muted playsInline className="h-full w-full object-cover" />
          {state === 'scanning' && (
            <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
              <div className="relative h-2/3 aspect-square rounded-xl border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]">
                <ScanLine className="absolute left-1/2 top-1/2 h-6 w-6 -translate-x-1/2 -translate-y-1/2 text-white/70" />
              </div>
            </div>
          )}
          {state !== 'scanning' && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-6 text-center text-[11px] text-[var(--text-secondary)]">
              {state === 'starting' ? (
                <>
                  <Loader2 className="h-5 w-5 animate-spin" />
                  {t('library:qr.starting')}
                </>
              ) : (
                <p>{t(state === 'denied' ? 'library:qr.denied' : 'library:qr.noCamera')}</p>
              )}
            </div>
          )}
        </div>

        {message && <p className="mt-2 text-[11px] text-amber-300/90">{message}</p>}

        <div className="mt-3 flex items-center justify-between gap-2">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (file) void decodeFile(file);
            }}
          />
          <StudioButton size="sm" onClick={() => fileRef.current?.click()}>
            <ImageUp className="h-3.5 w-3.5" />
            {t('library:qr.chooseImage')}
          </StudioButton>
          <StudioButton size="sm" variant="ghost" onClick={onClose}>
            {t('library:qr.close')}
          </StudioButton>
        </div>
      </motion.div>
    </div>
  );
}
