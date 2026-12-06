import { getCurrentWindow } from '@tauri-apps/api/window';
import { Minus, ShieldCheck, Square, X } from 'lucide-react';
import { QuickAccessMenu, type QuickMenuAction } from '../components/desktop/QuickAccessMenu';
import { useI18n } from '../localization';
import { isTauriRuntime } from '../services/tauriClient';
import { useAppStore } from '../stores/useAppStore';

export function TitleBar() {
  const { t } = useI18n();
  const appearance = useAppStore((s) => s.appearance);
  const setActiveNav = useAppStore((s) => s.setActiveNav);
  const launchDesktopShell = useAppStore((s) => s.launchDesktopShell);
  const closeDesktopShell = useAppStore((s) => s.closeDesktopShell);

  const handleMinimize = () => {
    if (isTauriRuntime()) void getCurrentWindow().minimize();
  };
  const handleMaximize = () => {
    if (isTauriRuntime()) void getCurrentWindow().toggleMaximize();
  };
  const handleClose = () => {
    if (isTauriRuntime()) void getCurrentWindow().close();
  };

  const handleQuickAction = (action: QuickMenuAction) => {
    if (action.kind === 'navigate') {
      setActiveNav(action.section);
    } else if (action.kind === 'restart-desktop') {
      void closeDesktopShell().then(() => launchDesktopShell(0));
    } else if (action.kind === 'exit-desktop') {
      void closeDesktopShell();
    }
  };

  return (
    <header
      data-tauri-drag-region
      className="flex h-11 shrink-0 select-none items-center justify-between border-b border-white/10 bg-obsidian-950/90 px-3"
    >
      <div className="flex items-center gap-2.5" data-tauri-drag-region>
        <QuickAccessMenu
          accentHex={appearance?.accent_color ?? '#00E5FF'}
          onAction={handleQuickAction}
        />
        <span className="text-xs font-semibold tracking-wide text-slate-100">
          {t('common:appName')}
        </span>
        <span className="rounded border border-white/10 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] text-slate-400">
          {isTauriRuntime() ? t('common:titleBar.nativeWin32') : t('common:titleBar.uiPreview')}
        </span>
      </div>

      <div className="flex items-center gap-3">
        <div className="hidden items-center gap-1.5 text-[11px] text-emerald-300/80 sm:flex">
          <ShieldCheck className="h-3.5 w-3.5" />
          <span>{t('common:titleBar.safeGuard')}</span>
        </div>

        <div className="flex items-center gap-1">
          <button
            onClick={handleMinimize}
            aria-label={t('common:titleBar.minimize')}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <Minus className="h-3.5 w-3.5" />
          </button>
          <button
            onClick={handleMaximize}
            aria-label={t('common:titleBar.maximize')}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-white/10 hover:text-white"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            onClick={handleClose}
            aria-label={t('common:titleBar.close')}
            className="rounded-md p-1.5 text-slate-400 transition hover:bg-rose-500/20 hover:text-rose-300"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>
    </header>
  );
}
