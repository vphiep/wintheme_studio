import type { ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, CheckCircle2, Loader2, X } from 'lucide-react';
import { useAppStore } from '../stores/useAppStore';
import { Sidebar } from './Sidebar';
import { TitleBar } from './TitleBar';
import { ThemePlanModal } from '../components/ThemePlanModal';

interface AppShellProps {
  children: ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const errorBanner = useAppStore((s) => s.errorBanner);
  const toastMessage = useAppStore((s) => s.toastMessage);
  const busyAction = useAppStore((s) => s.busyAction);
  const pendingPlan = useAppStore((s) => s.pendingPlan);
  const clearError = useAppStore((s) => s.clearError);
  const clearToast = useAppStore((s) => s.clearToast);
  const clearPendingPlan = useAppStore((s) => s.clearPendingPlan);
  const applyTheme = useAppStore((s) => s.applyTheme);

  return (
    <div className="flex h-screen flex-col bg-obsidian-950 text-slate-100">
      <TitleBar />

      <div className="flex min-h-0 flex-1">
        <Sidebar />

        <main className="relative flex-1 overflow-y-auto bg-[radial-gradient(ellipse_at_top_right,_rgba(0,229,255,0.06),_transparent_50%)] p-6">
          {errorBanner && (
            <div className="mb-4 flex items-center justify-between rounded-xl border border-rose-500/30 bg-rose-500/10 px-4 py-2.5 text-xs text-rose-200">
              <div className="flex items-center gap-2">
                <AlertCircle className="h-4 w-4 shrink-0 text-rose-400" />
                <span>{errorBanner}</span>
              </div>
              <button onClick={clearError} className="text-rose-300 hover:text-white">
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}

          {children}

          <AnimatePresence>
            {(busyAction || toastMessage) && (
              <motion.div
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 12 }}
                className="glass-surface-elevated fixed bottom-5 right-6 z-40 flex items-center gap-2.5 rounded-xl px-4 py-2.5 text-xs shadow-xl"
              >
                {busyAction ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin text-cyanaccent-400" />
                    <span>{busyAction}</span>
                  </>
                ) : (
                  <>
                    <CheckCircle2 className="h-3.5 w-3.5 text-emerald-400" />
                    <span>{toastMessage}</span>
                    <button onClick={clearToast} className="ml-2 text-slate-400 hover:text-white">
                      <X className="h-3 w-3" />
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </main>
      </div>

      <ThemePlanModal
        plan={pendingPlan}
        busy={Boolean(busyAction)}
        onCancel={clearPendingPlan}
        onConfirm={(id) => void applyTheme(id)}
      />
    </div>
  );
}
